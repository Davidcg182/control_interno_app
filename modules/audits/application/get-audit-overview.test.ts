import { describe, expect, it } from 'vitest';
import { assignAuditLead } from './assign-audit-lead.ts';
import { addAuditParticipant } from './add-audit-participant.ts';
import { getAuditOverview } from './get-audit-overview.ts';
import { auditListLimit } from './list-audits.ts';
import {
  createInMemoryAudits,
  type InMemoryAudits,
  plantAssistant,
  plantAudit,
  plantAuditor,
  plantHead,
} from './testing/in-memory-audits.ts';
import { drawnSignature, plantPlanToApprove } from './testing/plan-approval-fixture.ts';
import type { AuditActor } from './actor.ts';

const overviewOf = async (audits: InMemoryAudits, actor: AuditActor) => {
  const found = await getAuditOverview(audits, { actor });
  if (!found.ok) throw new Error(found.error);
  return found.value;
};

// The fixture of a complete plan that should have started on 2026-12-10; today is 2026-12-12.
const start = { date: '2026-12-10', alert: 'overdue' };
const complete = { regulationsMissing: false, missingBoxes: 0, pendingSignatures: [] };

describe('getAuditOverview', () => {
  it('tells each person what they can do about the plan (CA1, CA2, CA3)', async () => {
    const { audits, auditId, lead, companion, assistant, head } = await plantPlanToApprove();
    const leadName = audits.store.members.find((m) => m.userId === lead.userId)?.displayName;
    const audit = {
      id: auditId,
      title: 'Contratación',
      leadName,
      currentStep: 'plan',
      plan: { status: 'pending', ...complete, start },
    };
    const seenBy = (actor: AuditActor) => overviewOf(audits, actor);

    expect(await seenBy(lead)).toEqual({
      audits: [{ ...audit, role: 'lead_auditor', canAct: true }],
      truncated: false,
    });
    expect((await seenBy(head)).audits).toEqual([{ ...audit, role: null, canAct: true }]);
    expect((await seenBy(companion)).audits).toEqual([
      { ...audit, role: 'auditor', canAct: false },
    ]);
    expect((await seenBy(assistant)).audits).toEqual([
      { ...audit, role: 'assistant', canAct: false },
    ]);
  });

  it('follows the plan as it is approved, signed and replaced (CA4)', async () => {
    const plan = await plantPlanToApprove();
    const now = async () => (await overviewOf(plan.audits, plan.lead)).audits[0];

    await plan.save(1, { scope: '', agenda: [] });
    expect(await now()).toMatchObject({ plan: { status: 'pending', missingBoxes: 2 } });
    await plan.save(2);

    await plan.approve({ revision: 3, signatures: { lead_auditor: drawnSignature } });
    expect(await now()).toMatchObject({
      currentStep: 'checklist',
      plan: { status: 'approved', start: null, pendingSignatures: ['process_owner'] },
    });

    await plan.addSigned();
    expect(await now()).toMatchObject({ plan: { status: 'approved', pendingSignatures: [] } });

    await plan.startVersion();
    expect(await now()).toMatchObject({
      currentStep: 'plan',
      plan: { status: 'to_reapprove', ...complete, start },
    });

    await plan.approve();
    expect(await now()).toMatchObject({
      plan: { status: 'approved', pendingSignatures: ['lead_auditor', 'process_owner'] },
    });
  });

  it('puts the most urgent first and then the most recent (CA6)', async () => {
    const { audits, auditId, head, lead } = await plantPlanToApprove();
    const other = await plantAudit(audits, { head, lead, title: 'Tesorería' });

    expect((await overviewOf(audits, head)).audits.map((a) => a.id)).toEqual([auditId, other]);
  });

  it('has no current step once every step is completed', async () => {
    const { audits, head } = await plantPlanToApprove();
    for (const audit of audits.store.audits) audit.completedSteps = 6;

    expect((await overviewOf(audits, head)).audits).toMatchObject([{ currentStep: null }]);
  });

  it('names nobody when the lead was disabled, and the new one after it changes', async () => {
    const { audits, auditId, lead, companion, head } = await plantPlanToApprove();
    audits.disableMember(lead.userId);
    expect((await overviewOf(audits, head)).audits).toMatchObject([{ leadName: null }]);

    await assignAuditLead(audits, { actor: head, auditId, userId: companion.userId });
    expect((await overviewOf(audits, companion)).audits).toMatchObject([
      { leadName: expect.stringContaining('Auditor') as string, canAct: true },
    ]);
  });

  it('shows nothing of another entity nor of an audit without a part in it (CA14)', async () => {
    const { audits, entityId, lead } = await plantPlanToApprove();
    const outsider = plantAuditor(audits, { entityId });
    const otherHead = plantHead(audits);

    const nothing = { audits: [], truncated: false };
    expect(await overviewOf(audits, outsider)).toEqual(nothing);
    expect(await overviewOf(audits, otherHead)).toEqual(nothing);
    expect(await overviewOf(audits, { ...otherHead, userId: lead.userId })).toEqual(nothing);
  });

  it('forbids an actor without audits:audit:read', async () => {
    const { audits, lead } = await plantPlanToApprove();

    expect(await getAuditOverview(audits, { actor: { ...lead, capabilities: [] } })).toEqual({
      ok: false,
      error: 'forbidden',
    });
  });

  it('says when there are more audits than it reads', async () => {
    let minutes = 0;
    const audits = createInMemoryAudits({
      now: () => new Date(Date.UTC(2026, 11, 2, 8, minutes++)),
    });
    const head = plantHead(audits);
    const plant = (title: string) => plantAudit(audits, { head, lead: head, title });
    await plant('La primera');
    for (let i = 1; i < auditListLimit; i++) await plant('Otra');
    expect(await overviewOf(audits, head)).toMatchObject({ truncated: false });

    await plant('La última');

    const { audits: listed, truncated } = await overviewOf(audits, head);
    expect(truncated).toBe(true);
    expect(listed).toHaveLength(auditListLimit);
    expect(listed[0]?.title).toBe('La última');
    expect(listed.some((a) => a.title === 'La primera')).toBe(false);
  });

  it('leaves no entry in the activity log', async () => {
    const { audits, auditId, entityId, head } = await plantPlanToApprove();
    const assistant = plantAssistant(audits, { entityId });
    await addAuditParticipant(audits, { actor: head, auditId, userId: assistant.userId });
    const before = [...audits.store.activityEntries];

    await overviewOf(audits, assistant);

    expect(audits.store.activityEntries).toEqual(before);
  });
});
