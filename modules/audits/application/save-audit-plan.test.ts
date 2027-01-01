import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { type AuditPlanContent, emptyAgendaRow, emptyAuditPlan } from '../domain/audit-plan.ts';
import { completeStep } from '../domain/audit-steps.ts';
import type { AuditActor } from './actor.ts';
import { addAuditParticipant } from './add-audit-participant.ts';
import { assignAuditLead } from './assign-audit-lead.ts';
import { changeAuditRegulations } from './change-audit-regulations.ts';
import { getAuditPlan } from './get-audit-plan.ts';
import { saveAuditPlan, type SaveAuditPlanInput } from './save-audit-plan.ts';
import {
  createInMemoryAudits,
  plantAssistant,
  plantAudit,
  plantAuditor,
  plantHead,
} from './testing/in-memory-audits.ts';

const law87 = 'LEY-87-1993';
const now = new Date('2026-12-12T15:00:00Z');

const plan = (content: Partial<AuditPlanContent> = {}): AuditPlanContent => ({
  ...emptyAuditPlan,
  ...content,
});

const fullPlan = plan({
  startDate: '2026-12-10',
  endDate: '2026-12-20',
  auditNumber: '007',
  objective: 'Verificar el proceso',
  otherReferenceDocuments: 'Manual de contratación',
  criteria: [
    { regulationCode: law87, text: 'Artículo 2' },
    { regulationCode: null, text: 'Manual interno' },
  ],
  agenda: [{ ...emptyAgendaRow, activity: 'Apertura', startTime: '08:00', endTime: '09:00' }],
});

async function setup() {
  const audits = createInMemoryAudits({ now: () => now });
  const lead = plantAuditor(audits);
  const { entityId } = lead;
  const companion = plantAuditor(audits, { entityId });
  const assistant = plantAssistant(audits, { entityId });
  const head = plantHead(audits, { entityId });
  const auditId = await plantAudit(audits, { head, lead });
  for (const { userId } of [companion, assistant]) {
    await addAuditParticipant(audits, { actor: head, auditId, userId });
  }
  const save = (
    actor: AuditActor,
    revision: number,
    content: Partial<AuditPlanContent>,
    overrides: Partial<SaveAuditPlanInput> = {},
  ) => saveAuditPlan(audits, { actor, auditId, revision, content: plan(content), ...overrides });
  const read = async (actor: AuditActor = lead) => {
    const found = await getAuditPlan(audits, { actor, auditId });
    if (!found.ok) throw new Error(found.error);
    return found.value;
  };
  return {
    audits,
    lead,
    companion,
    assistant,
    head,
    entityId,
    auditId,
    save,
    read,
    chooseLaw87: () =>
      changeAuditRegulations(audits, { actor: head, auditId, add: [law87], remove: [] }),
    nameOf: (actor: AuditActor) =>
      audits.store.members.find((m) => m.userId === actor.userId)?.displayName,
    changes: () =>
      audits.store.activityEntries.filter((e) => e.action === 'audits:audit:plan_updated'),
    // Runs a change that must be refused, and checks that neither the plan nor the log moved.
    refused: async (...args: Parameters<typeof save>) => {
      const before = structuredClone([audits.store.plans, audits.store.activityEntries]);
      const result = await save(...args);
      expect([audits.store.plans, audits.store.activityEntries]).toEqual(before);
      return result;
    },
  };
}

describe('writing the plan of an audit', () => {
  it('reads an empty plan, without a last change, until somebody saves it (CA1)', async () => {
    const { read } = await setup();

    expect(await read()).toEqual({
      content: emptyAuditPlan,
      revision: 0,
      canEdit: true,
      lastChange: null,
      planId: null,
      version: 1,
      canManage: true,
      missing: expect.arrayContaining(['startDate', 'criteria', 'agenda']) as unknown,
      approval: null,
      previousVersions: [],
    });
  });

  it('lets a head who takes no part and the lead save it, and reads it back the same (CA1)', async () => {
    const { save, read, head, lead, chooseLaw87, nameOf, audits } = await setup();
    await chooseLaw87();

    expect(await save(head, 0, fullPlan)).toEqual({ ok: true, value: { changed: true } });
    expect(await read()).toMatchObject({
      content: fullPlan,
      revision: 1,
      canEdit: true,
      lastChange: { displayName: nameOf(head), at: now },
    });
    expect((await save(lead, 1, { ...fullPlan, scope: 'Vigencia 2026' })).ok).toBe(true);
    expect(await read(head)).toMatchObject({
      content: { ...fullPlan, scope: 'Vigencia 2026' },
      revision: 2,
      lastChange: { displayName: nameOf(lead) },
    });
    expect(audits.store.plans).toHaveLength(1);
    expect(audits.store.plans[0]).toMatchObject({ version: 1, revision: 2 });
  });

  it('keeps an incomplete plan of an audit without norms (CA1, D2)', async () => {
    const { save, read, lead } = await setup();

    await save(lead, 0, { objective: 'Verificar' });

    expect((await read()).content).toEqual(plan({ objective: 'Verificar' }));
  });

  it('gives no name for a last change of somebody who was disabled', async () => {
    const { audits, save, read, lead, head } = await setup();
    await save(lead, 0, { objective: 'Verificar' });
    audits.disableMember(lead.userId);

    expect((await read(head)).lastChange).toEqual({ displayName: null, at: now });
  });
});

describe('who may write it (CA2, CA3)', () => {
  it('is not a companion, an assistant, nor who reads every audit: they only read', async () => {
    const { save, read, refused, lead, companion, assistant, head } = await setup();
    await save(lead, 0, { objective: 'Verificar' });
    const reader = {
      ...head,
      capabilities: head.capabilities.filter((c) => c !== 'audits:audit:update_all'),
    };

    for (const actor of [companion, assistant, reader]) {
      expect(await read(actor)).toMatchObject({
        content: { objective: 'Verificar' },
        canEdit: false,
      });
      expect(await refused(actor, 1, { objective: 'Otro' })).toEqual({
        ok: false,
        error: 'forbidden',
      });
    }
  });

  it('is no longer who stopped being the lead, but who took over', async () => {
    const { audits, save, read, refused, lead, companion, head, auditId } = await setup();
    await assignAuditLead(audits, { actor: head, auditId, userId: companion.userId });

    expect((await read(lead)).canEdit).toBe(false);
    expect(await refused(lead, 0, { scope: 'x' })).toEqual({ ok: false, error: 'forbidden' });
    expect((await read(companion)).canEdit).toBe(true);
    expect((await save(companion, 0, { scope: 'x' })).ok).toBe(true);
  });

  it('needs to be able to edit audits, and to read them to see it', async () => {
    const { audits, read, refused, lead, auditId } = await setup();
    const readsOnly = { ...lead, capabilities: ['audits:access', 'audits:audit:read'] };
    const nothing = { ...lead, capabilities: ['audits:access'] };

    expect((await read(readsOnly)).canEdit).toBe(false);
    expect(await refused(readsOnly, 0, { scope: 'x' })).toEqual({ ok: false, error: 'forbidden' });
    expect(await getAuditPlan(audits, { actor: nothing, auditId })).toEqual({
      ok: false,
      error: 'forbidden',
    });
  });

  it('answers the same not_found to a colleague, another entity and an unknown audit', async () => {
    const { audits, refused, lead, entityId, auditId } = await setup();
    const missing = { ok: false, error: 'not_found' };

    for (const actor of [plantAuditor(audits, { entityId }), plantHead(audits)]) {
      expect(await refused(actor, 0, { scope: 'x' })).toEqual(missing);
      expect(await getAuditPlan(audits, { actor, auditId })).toEqual(missing);
    }
    const unknown = newId();
    expect(await refused(lead, 0, { scope: 'x' }, { auditId: unknown })).toEqual(missing);
    expect(await getAuditPlan(audits, { actor: lead, auditId: unknown })).toEqual(missing);
  });
});

describe('what it refuses', () => {
  it('is a plan somebody else changed since it was read (CA4)', async () => {
    const { save, read, refused, lead, head } = await setup();
    await save(head, 0, { scope: 'Del Jefe' });

    expect(await refused(lead, 0, { scope: 'Del líder' })).toEqual({
      ok: false,
      error: 'plan_changed',
    });
    expect((await read()).content.scope).toBe('Del Jefe');
  });

  it('is a criterion on a norm the audit does not have (CA5)', async () => {
    const { refused, lead } = await setup();

    expect(await refused(lead, 0, fullPlan)).toEqual({
      ok: false,
      error: 'criterion_regulation_not_chosen',
    });
  });

  it('is not a criterion on a chosen norm that was retired since (D10)', async () => {
    const { audits, save, lead, chooseLaw87 } = await setup();
    await chooseLaw87();
    audits.regulationsStore.retired.add(law87);

    expect((await save(lead, 0, fullPlan)).ok).toBe(true);
  });

  it('is dates out of order, naming the fields (CA8)', async () => {
    const { refused, lead } = await setup();

    expect(await refused(lead, 0, { startDate: '2026-12-10', endDate: '2026-12-09' })).toEqual({
      ok: false,
      error: 'dates_out_of_order',
      fields: ['endDate'],
    });
  });

  it('is any change once the plan is approved, also to the head (CA12)', async () => {
    const { audits, save, read, refused, lead, head, entityId, auditId } = await setup();
    await save(lead, 0, { scope: 'x' });
    await audits.audits.updateProgress(entityId, auditId, (n) => completeStep(n, 'plan'));

    for (const actor of [lead, head]) {
      expect(await refused(actor, 1, { scope: 'y' })).toEqual({
        ok: false,
        error: 'plan_approved',
      });
      expect((await read(actor)).canEdit).toBe(false);
    }
  });
});

describe('the trace of a change (CA11)', () => {
  it('says who and which plan, and nothing that was written', async () => {
    const { audits, save, lead, entityId, auditId, changes } = await setup();

    await save(lead, 0, { scope: 'Vigencia 2026' }, { correlationId: 'corr-0001' });
    await save(lead, 1, { scope: 'Vigencia 2027' });

    const planId = audits.store.plans[0]?.id;
    expect(changes()).toHaveLength(2);
    expect(changes()[0]).toEqual({
      id: expect.any(String) as string,
      entityId,
      recordedBy: lead.userId,
      origin: 'user',
      action: 'audits:audit:plan_updated',
      subject: { type: 'audit', id: auditId },
      details: { planId },
      correlationId: 'corr-0001',
    });
    expect(changes()[1]).toMatchObject({ details: { planId } });
  });

  it('is left once when the log failed and the same plan is sent again, by its author', async () => {
    const { audits, save, lead, head, auditId, changes } = await setup();
    const activityLog = { record: () => Promise.reject(new Error('log down')) };
    const content = plan({ scope: 'Vigencia 2026' });
    await expect(
      saveAuditPlan({ ...audits, activityLog }, { actor: lead, auditId, revision: 0, content }),
    ).rejects.toThrow('log down');
    expect(changes()).toEqual([]);

    // The head sends the same thing: the change is still of who made it.
    for (const actor of [head, lead, lead]) {
      expect(await save(actor, 0, content)).toEqual({ ok: true, value: { changed: false } });
    }

    expect(changes()).toHaveLength(1);
    expect(changes()[0]).toMatchObject({ recordedBy: lead.userId });
  });

  it('is none when an empty plan is sent and there is none yet', async () => {
    const { audits, save, lead, changes } = await setup();

    expect(await save(lead, 0, {})).toEqual({ ok: true, value: { changed: false } });
    expect([audits.store.plans, changes()]).toEqual([[], []]);
  });
});
