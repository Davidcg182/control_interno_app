import { ownerPool, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { afterAll, describe, expect, it } from 'vitest';
import type { AuditActor } from '../application/actor.ts';
import { addSignedPlanDocument } from '../application/add-signed-plan-document.ts';
import { approveAuditPlan } from '../application/approve-audit-plan.ts';
import { assignAuditLead } from '../application/assign-audit-lead.ts';
import { changeAuditRegulations } from '../application/change-audit-regulations.ts';
import { getAuditOverview } from '../application/get-audit-overview.ts';
import { getAuditPlan } from '../application/get-audit-plan.ts';
import { saveAuditPlan } from '../application/save-audit-plan.ts';
import { startPlanVersion } from '../application/start-plan-version.ts';
import {
  changeReason,
  completePlan,
  createInMemoryAudits,
  drawnSignature,
  plantAudit,
  plantAuditor,
  plantHead,
  signedPdf,
} from '../application/testing/index.ts';
import type { AuditPlanContent } from '../domain/audit-plan.ts';
import { createDrizzleAuditRepository } from './drizzle-audit-repository.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();
const repository = createDrizzleAuditRepository(db);
const law87 = 'LEY-87-1993';
const decree1083 = 'DEC-1083-2015';

afterAll(async () => {
  await close();
  await owner.end();
});

// The use cases over the real repository; the other modules stay in memory.
function setup() {
  const fakes = createInMemoryAudits();
  const deps = { ...fakes, audits: repository };
  const head = plantHead(fakes);
  const { entityId } = head;
  const ana = plantAuditor(fakes, { entityId });
  const luis = plantAuditor(fakes, { entityId });
  fakes.formsFake.plantVersion({
    entityId,
    code: 'FO-EM-03',
    formVersion: '02',
    effectiveFrom: '2026-01-01',
  });
  const must = async (result: Promise<{ ok: boolean; error?: unknown }>) => {
    const answered = await result;
    if (!answered.ok) throw new Error(JSON.stringify(answered.error));
  };
  const planned = async (
    lead: AuditActor,
    title: string,
    codes: string[],
    content: Partial<AuditPlanContent> = {},
  ) => {
    const auditId = await plantAudit(deps, { head, lead, title });
    const actor = head;
    const norms = { actor, auditId, add: codes, remove: [] };
    if (codes.length > 0) await must(changeAuditRegulations(deps, norms));
    const save = (revision: number, changes: Partial<AuditPlanContent>) =>
      must(
        saveAuditPlan(deps, {
          actor,
          auditId,
          revision,
          content: {
            ...completePlan,
            criteria: [{ regulationCode: null, text: 'Manual' }],
            ...changes,
          },
        }),
      );
    await save(0, content);
    const planId = async () => (await repository.findPlan(entityId, auditId))?.id ?? '';
    return {
      auditId,
      save,
      approve: (revision: number, signed = true) =>
        must(
          approveAuditPlan(deps, {
            actor,
            auditId,
            approvalId: newId(),
            revision,
            signatures: signed ? { lead_auditor: drawnSignature } : {},
          }),
        ),
      addSigned: async () =>
        must(
          addSignedPlanDocument(deps, {
            actor,
            auditId,
            planId: await planId(),
            documentId: newId(),
            bytes: signedPdf,
          }),
        ),
      startVersion: () =>
        must(startPlanVersion(deps, { actor, auditId, planId: newId(), reason: changeReason })),
    };
  };
  const listFor = (actor: AuditActor, includeAll = false, limit = 200) =>
    repository.listOverview(actor.entityId, actor.userId, includeAll, limit);
  return { deps, head, ana, luis, entityId, planned, listFor };
}

describe('listOverview', () => {
  it('is empty without audits', async () => {
    const { head, listFor } = setup();

    expect(await listFor(head, true)).toEqual([]);
  });

  it('gives each audit its own lead, norms and plan', async () => {
    const { deps, head, ana, luis, planned, listFor } = setup();
    const first = await planned(ana, 'Contratación', [law87], { scope: 'Uno' });
    const second = await planned(luis, 'Tesorería', [law87, decree1083], { scope: 'Dos' });
    const bare = await plantAudit(deps, { head, lead: ana, title: 'Almacén' });

    const nothingSigned = { completedSteps: 0, drawn: [], hasSignedDocument: false };
    const listed = await listFor(head, true);

    expect(listed.map((a) => a.id)).toEqual([bare, second.auditId, first.auditId]);
    expect(listed).toMatchObject([
      { ...nothingSigned, leadUserId: ana.userId, chosenCodes: [], plan: null, role: null },
      {
        ...nothingSigned,
        leadUserId: luis.userId,
        chosenCodes: [decree1083, law87],
        plan: { version: 1, content: { scope: 'Dos' } },
      },
      {
        ...nothingSigned,
        leadUserId: ana.userId,
        chosenCodes: [law87],
        plan: { version: 1, content: { scope: 'Uno' } },
      },
    ]);
    expect((await listFor(head, true, 1)).map((a) => a.id)).toEqual([bare]);
  });

  it('reads the last version, and only the documents of the one in force', async () => {
    const { ana, planned, listFor } = setup();
    const audit = await planned(ana, 'Contratación', [law87]);
    const now = async () => (await listFor(ana))[0];

    await audit.approve(1);
    expect(await now()).toMatchObject({
      completedSteps: 1,
      plan: null,
      chosenCodes: [],
      drawn: ['lead_auditor'],
      hasSignedDocument: false,
    });
    await audit.addSigned();
    expect(await now()).toMatchObject({ hasSignedDocument: true });

    await audit.startVersion();
    await audit.save(1, { scope: 'Corregido' });
    expect(await now()).toMatchObject({
      completedSteps: 0,
      plan: { version: 2, content: { scope: 'Corregido' } },
      drawn: [],
      hasSignedDocument: false,
    });

    await audit.approve(2, false);
    expect(await now()).toMatchObject({ drawn: [], hasSignedDocument: false });
  });

  it('shows neither another entity nor an audit without a part in it (CA14)', async () => {
    const { deps, head, ana, luis, planned, listFor } = setup();
    const { auditId } = await planned(ana, 'Contratación', [law87]);
    const stranger = setup().head;

    expect(await listFor(luis)).toEqual([]);
    expect(await listFor(stranger, true)).toEqual([]);
    expect(await listFor({ ...stranger, userId: ana.userId }, true)).toEqual([]);

    await assignAuditLead(deps, { actor: head, auditId, userId: luis.userId });
    expect(await listFor(luis)).toMatchObject([{ role: 'lead_auditor', leadUserId: luis.userId }]);
    expect(await listFor(ana)).toMatchObject([{ role: 'auditor', leadUserId: luis.userId }]);
  });

  it('says the same as the screen of each plan', async () => {
    const { deps, head, ana, luis, planned } = setup();
    await plantAudit(deps, { head, lead: ana, title: 'Sin plan' });
    await planned(ana, 'Incompleto', [], { scope: '', objective: '' });
    await planned(luis, 'Completo', [law87]);
    await (await planned(luis, 'Aprobado', [law87])).approve(1);
    const replaced = await planned(ana, 'Reabierto', [law87]);
    await replaced.approve(1);
    await replaced.addSigned();
    await replaced.startVersion();

    const overview = await getAuditOverview(deps, { actor: head });
    if (!overview.ok) throw new Error(overview.error);

    expect(overview.value.audits).toHaveLength(5);
    for (const { id, title, plan, canAct } of overview.value.audits) {
      const screen = await getAuditPlan(deps, { actor: head, auditId: id });
      if (!screen.ok) throw new Error(screen.error);
      const { missing, approval, version, canManage } = screen.value;
      const boxes = new Set(missing.map((path) => path.split('.')[0]));
      expect({ title, ...plan, canAct }).toMatchObject({
        title,
        canAct: canManage,
        regulationsMissing: boxes.delete('referenceDocuments'),
        missingBoxes: boxes.size,
        status: approval ? 'approved' : version > 1 ? 'to_reapprove' : 'pending',
        pendingSignatures: approval?.pendingSignatures ?? [],
      });
    }
  });
});
