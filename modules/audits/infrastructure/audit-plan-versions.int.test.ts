import { withEntityContext } from '@app/database/client';
import { newEntityId, ownerPool, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { err, ok } from '@app/kernel/result';
import { afterAll, describe, expect, it } from 'vitest';
import type { NewPlanApproval } from '../application/index.ts';
import { Audit } from '../domain/audit.ts';
import { leadOf } from '../domain/audit-participant.ts';
import { changeAuditPlan, isPlanApproved } from '../domain/audit-plan.ts';
import { changeSelection } from '../domain/audit-regulations.ts';
import { approvePlan, startNewVersion } from '../domain/plan-approval.ts';
import { completePlan } from '../domain/testing/complete-plan.ts';
import { auditPlanAnnulments, auditPlanApprovals, auditPlanDocuments } from './audits.schema.ts';
import { createDrizzleAuditRepository } from './drizzle-audit-repository.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();
const repository = createDrizzleAuditRepository(db);
const law87 = 'LEY-87-1993';
const decree1083 = 'DEC-1083-2015';
const reason = 'Cambió el alcance';

afterAll(async () => {
  await close();
  await owner.end();
});

const fileOf = (id: string) => ({
  objectKey: `plans/${id}.pdf`,
  sha256: 'a'.repeat(64),
  sizeBytes: 1200,
});

// An audit on LEY-87-1993 with a complete plan.
async function setup() {
  const entityId = newEntityId();
  const userId = newId();
  const audit = Audit.create({ id: newId(), entityId, title: 'Contratación' });
  if (!audit.ok) throw new Error(audit.error);
  const auditId = audit.value.id;
  await repository.create(audit.value, leadOf(audit.value, userId));
  const changeNorms = (add: string[], remove: string[] = []) =>
    repository.updateSelection(entityId, auditId, (current, inUse, steps) =>
      changeSelection(
        current,
        { add, remove },
        { userId, editAny: true },
        { approved: isPlanApproved(steps), inUse },
      ),
    );
  const save = (revision: number, scope: string) =>
    repository.updatePlan(
      entityId,
      auditId,
      { planId: newId(), changeId: newId(), userId },
      ({ plan, ...state }) => {
        const change = changeAuditPlan(
          plan,
          { revision, content: { ...completePlan, scope } },
          state,
        );
        return change.ok ? ok({ ...change.value, decisions: [] }) : change;
      },
    );
  await changeNorms([law87]);
  await save(0, 'Vigencia 2026');
  const planOf = async () => {
    const plan = await repository.findPlan(entityId, auditId);
    if (!plan) throw new Error('No plan');
    return plan;
  };

  const approve = async (changes: Partial<NewPlanApproval> = {}, revision = 1) => {
    const documentId = newId();
    return repository.approvePlan(
      entityId,
      auditId,
      {
        id: newId(),
        planId: (await planOf()).id,
        approvedBy: userId,
        formVersionId: newId(),
        regulationVersions: { [law87]: newId() },
        document: { ...fileOf(documentId), id: documentId, signatures: ['lead_auditor'] },
        ...changes,
      },
      (state) => approvePlan(state, { revision, chosenCodes: [law87] }),
    );
  };
  const startVersion = (planId = newId()) =>
    repository.startPlanVersion(entityId, auditId, { planId, userId }, (steps) =>
      startNewVersion(steps, reason),
    );
  const addSigned = (planId: string, id = newId()) =>
    repository.addSignedDocument(
      entityId,
      auditId,
      { ...fileOf(id), id, planId, addedBy: userId },
      (version) => (version?.approval && !version.annulment ? ok(undefined) : err('refused')),
    );
  return {
    entityId,
    userId,
    auditId,
    changeNorms,
    save,
    planOf,
    approve,
    startVersion,
    addSigned,
    versions: () => repository.findPlanVersions(entityId, auditId),
    steps: async () =>
      (await repository.findVisible(entityId, auditId, userId, false))?.completedSteps,
  };
}

const outcomes = (results: readonly { ok: boolean; error?: string }[]) =>
  results.map((r) => (r.ok ? 'ok' : r.error)).sort();

describe('approving the plan of an audit (CA3)', () => {
  it('keeps the approval, its document and the progress, and reads them back', async () => {
    const { approve, versions, steps, planOf, userId } = await setup();
    const approval = {
      id: newId(),
      formVersionId: newId(),
      regulationVersions: { [law87]: newId(), 'LEY-1-1900': null },
    };
    expect(await versions()).toMatchObject([{ version: 1, approval: null, documents: [] }]);

    expect(await approve(approval)).toEqual({ ok: true, value: undefined });

    expect(await steps()).toBe(1);
    expect(await versions()).toEqual([
      {
        id: (await planOf()).id,
        version: 1,
        approval: {
          ...approval,
          planRevision: 1,
          approvedBy: userId,
          approvedAt: expect.any(Date) as Date,
        },
        annulment: null,
        documents: [
          {
            id: expect.any(String) as string,
            kind: 'approved',
            signatures: ['lead_auditor'],
            objectKey: expect.stringContaining('plans/') as string,
            sha256: 'a'.repeat(64),
            sizeBytes: 1200,
            addedBy: userId,
            createdAt: expect.any(Date) as Date,
          },
        ],
      },
    ]);
  });

  it('keeps nothing when it is refused, or when its document cannot be kept', async () => {
    const { approve, versions, steps } = await setup();
    const id = newId();

    expect(await approve({}, 7)).toEqual({ ok: false, error: 'plan_changed' });
    await expect(
      approve({ document: { ...fileOf(id), id, sizeBytes: 0, signatures: [] } }),
    ).rejects.toThrow();

    expect(await steps()).toBe(0);
    expect(await versions()).toMatchObject([{ approval: null, documents: [] }]);
  });

  it('happens once when two people approve at the same time (CA7)', async () => {
    const { approve, versions } = await setup();

    expect(outcomes(await Promise.all([approve(), approve()]))).toEqual(['ok', 'plan_approved']);
    expect((await versions())[0]?.documents).toHaveLength(1);
  });

  it('never approves what was not read, whoever comes first (CA6)', async () => {
    for (let round = 0; round < 5; round++) {
      const { approve, save, changeNorms, planOf, versions, entityId, auditId } = await setup();

      const [approved, saved] = await Promise.all([approve(), save(1, 'Otro alcance')]);
      expect(approved.ok).toBe(!saved.ok);
      expect((await planOf()).content.scope).toBe(approved.ok ? 'Vigencia 2026' : 'Otro alcance');

      if (!approved.ok) continue;
      const other = await setup();
      const [first, norms] = await Promise.all([other.approve(), other.changeNorms([decree1083])]);
      expect(first.ok).toBe(!norms.ok);
      expect(await changeNorms([decree1083])).toEqual({ ok: false, error: 'plan_approved' });
      expect(await repository.findSelection(entityId, auditId)).toHaveLength(1);
      expect((await versions())[0]?.approval).not.toBeNull();
    }
  });
});

describe('a new version of the plan (CA10)', () => {
  it('copies the content, annuls the approved one and opens the step again', async () => {
    const { approve, save, startVersion, versions, planOf, steps, userId } = await setup();
    await save(1, 'Vigencia 2027');
    await approve({}, 2);
    const before = await planOf();
    const planId = newId();

    expect(await startVersion(planId)).toEqual({ ok: true, value: { previousPlanId: before.id } });

    expect(await planOf()).toMatchObject({
      id: planId,
      version: 2,
      revision: 1,
      content: before.content,
      updatedBy: userId,
    });
    expect(await steps()).toBe(0);
    expect(await versions()).toMatchObject([
      { id: planId, version: 2, approval: null, annulment: null, documents: [] },
      {
        id: before.id,
        annulment: { reason, annulledBy: userId, annulledAt: expect.any(Date) as Date },
        documents: [{ kind: 'approved' }],
      },
    ]);
    expect((await approve()).ok).toBe(true);
  });

  it('is one when two people start it at the same time', async () => {
    const { approve, startVersion, versions } = await setup();
    await approve();

    expect(outcomes(await Promise.all([startVersion(), startVersion()]))).toEqual([
      'ok',
      'plan_not_approved',
    ]);
    expect(await versions()).toHaveLength(2);
  });
});

describe('the signed documents (CA8)', () => {
  it('are kept every one, the last one first, and a repeat adds none', async () => {
    const { approve, addSigned, planOf, versions } = await setup();
    await approve();
    const { id: planId } = await planOf();
    const [first, second] = [newId(), newId()];

    for (const id of [first, second, second]) await addSigned(planId, id);

    expect((await versions())[0]?.documents.map((d) => [d.id, d.kind])).toEqual([
      [second, 'signed'],
      [first, 'signed'],
      [expect.any(String), 'approved'],
    ]);
  });

  it('are none for a plan that does not take them', async () => {
    const { addSigned, planOf, versions } = await setup();

    expect(await addSigned((await planOf()).id)).toEqual({ ok: false, error: 'refused' });
    expect(await addSigned(newId())).toEqual({ ok: false, error: 'refused' });
    expect((await versions())[0]?.documents).toEqual([]);
  });
});

describe('what was approved', () => {
  const tables = ['audit_plan_approvals', 'audit_plan_documents', 'audit_plan_annulments'];

  async function approvedAndAnnulled() {
    const plan = await setup();
    await plan.approve();
    await plan.startVersion();
    return plan;
  }

  it('is never rewritten nor deleted, not even by the owner of the tables', async () => {
    const { entityId } = await approvedAndAnnulled();

    for (const table of tables) {
      for (const change of [
        `update ${table} set entity_id = entity_id where entity_id = '${entityId}'`,
        `delete from ${table} where entity_id = '${entityId}'`,
      ]) {
        await expect(
          withEntityContext(db, entityId, (tx) => tx.execute(change)),
        ).rejects.toMatchObject({ cause: { code: '42501' } });
        await expect(owner.query(change)).rejects.toThrow('append-only');
      }
    }
  });

  it('is neither seen nor changed from another entity, also without a filter', async () => {
    const { entityId, auditId } = await approvedAndAnnulled();
    const other = newEntityId();
    const rowsSeenFrom = async (seenFrom: string) =>
      withEntityContext(db, seenFrom, async (tx) => [
        (await tx.select().from(auditPlanApprovals)).length,
        (await tx.select().from(auditPlanDocuments)).length,
        (await tx.select().from(auditPlanAnnulments)).length,
      ]);

    expect(await rowsSeenFrom(entityId)).toEqual([1, 1, 1]);
    expect(await rowsSeenFrom(other)).toEqual([0, 0, 0]);
    expect(await repository.findPlanVersions(other, auditId)).toEqual([]);
    const never = () => {
      throw new Error('asked about an audit of another entity');
    };
    const missing = { ok: false, error: 'not_found' };
    const [id, planId, userId] = [newId(), newId(), newId()];
    expect(
      await repository.approvePlan(
        other,
        auditId,
        {
          id,
          planId,
          approvedBy: userId,
          formVersionId: id,
          regulationVersions: {},
          document: { ...fileOf(id), id, signatures: [] },
        },
        never,
      ),
    ).toEqual(missing);
    expect(await repository.startPlanVersion(other, auditId, { planId, userId }, never)).toEqual(
      missing,
    );
    expect(
      await repository.addSignedDocument(
        other,
        auditId,
        { ...fileOf(id), id, planId, addedBy: userId },
        never,
      ),
    ).toEqual(missing);
  });
});
