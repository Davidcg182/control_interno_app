import { newId } from '@app/kernel/id';
import { describe, expect, it, vi } from 'vitest';
import { addAuditParticipant } from './add-audit-participant.ts';
import { assignAuditLead } from './assign-audit-lead.ts';
import { removeAuditParticipant } from './remove-audit-participant.ts';
import {
  createInMemoryAudits,
  plantAssistant,
  plantAudit,
  plantAuditor,
  plantHead,
} from './testing/in-memory-audits.ts';

async function setup() {
  const audits = createInMemoryAudits();
  const head = plantHead(audits);
  const { entityId } = head;
  const ana = plantAuditor(audits, { entityId });
  const luis = plantAuditor(audits, { entityId });
  const aux = plantAssistant(audits, { entityId });
  const auditId = await plantAudit(audits, { head, lead: ana });
  audits.store.activityEntries.length = 0;

  const assign = (userId: string, actor = head) =>
    assignAuditLead(audits, { actor, auditId, userId, correlationId: 'req-0123456789' });
  const parts = () => Object.fromEntries(audits.store.participants.map((p) => [p.userId, p.role]));
  return { audits, head, ana, luis, aux, auditId, assign, parts };
}

describe('assignAuditLead', () => {
  it('names the new lead, keeps the previous one as auditor and records both', async () => {
    const { audits, head, ana, luis, auditId, assign, parts } = await setup();

    expect(await assign(luis.userId)).toEqual({ ok: true, value: undefined });

    expect(parts()).toEqual({ [ana.userId]: 'auditor', [luis.userId]: 'lead_auditor' });
    expect(audits.store.activityEntries).toEqual([
      {
        id: expect.any(String) as unknown,
        entityId: head.entityId,
        recordedBy: head.userId,
        origin: 'user',
        action: 'audits:audit:lead_changed',
        subject: { type: 'audit', id: auditId },
        correlationId: 'req-0123456789',
        details: { previousLeadUserId: ana.userId, leadUserId: luis.userId },
      },
    ]);
  });

  it('changes and records nothing when that person already leads', async () => {
    const { audits, ana, assign, parts } = await setup();

    expect((await assign(ana.userId)).ok).toBe(true);

    expect(parts()).toEqual({ [ana.userId]: 'lead_auditor' });
    expect(audits.store.activityEntries).toEqual([]);
  });

  it('promotes someone who already takes part, also one added as assistant who may now edit', async () => {
    const { audits, head, ana, aux, auditId, assign, parts } = await setup();
    await addAuditParticipant(audits, { actor: head, auditId, userId: aux.userId });
    audits.store.members = audits.store.members.map((m) =>
      m.userId === aux.userId ? { ...m, canEdit: true } : m,
    );

    expect((await assign(aux.userId)).ok).toBe(true);

    expect(parts()).toEqual({ [ana.userId]: 'auditor', [aux.userId]: 'lead_auditor' });
  });

  it('lets the previous lead be removed afterwards', async () => {
    const { audits, head, ana, luis, auditId, assign, parts } = await setup();
    await assign(luis.userId);

    const removed = await removeAuditParticipant(audits, {
      actor: head,
      auditId,
      userId: ana.userId,
    });

    expect(removed.ok).toBe(true);
    expect(parts()).toEqual({ [luis.userId]: 'lead_auditor' });
  });

  it('forbids without audits:participant:assign_all, even to the current lead', async () => {
    const { audits, ana, luis, assign, parts } = await setup();

    expect(await assign(luis.userId, ana)).toEqual({ ok: false, error: 'forbidden' });
    expect(parts()).toEqual({ [ana.userId]: 'lead_auditor' });
    expect(audits.store.activityEntries).toEqual([]);
  });

  it('answers not_found for an audit of another entity or a missing one', async () => {
    const { audits, auditId, ana } = await setup();
    const stranger = plantHead(audits);

    for (const id of [auditId, newId()]) {
      expect(
        await assignAuditLead(audits, { actor: stranger, auditId: id, userId: stranger.userId }),
      ).toEqual({ ok: false, error: 'not_found' });
    }
    expect(audits.store.participants.map((p) => p.userId)).toEqual([ana.userId]);
  });

  it('answers lead_not_assignable to who cannot lead and changes nothing', async () => {
    const { audits, ana, luis, aux, assign, parts } = await setup();
    audits.disableMember(luis.userId);
    const stranger = plantAuditor(audits);

    for (const userId of [aux.userId, luis.userId, stranger.userId, newId()]) {
      expect(await assign(userId)).toEqual({ ok: false, error: 'lead_not_assignable' });
    }
    expect(parts()).toEqual({ [ana.userId]: 'lead_auditor' });
    expect(audits.store.activityEntries).toEqual([]);
  });

  it('restores the previous lead when the log fails, and a retry changes and records once', async () => {
    const { audits, ana, luis, assign, parts } = await setup();
    vi.spyOn(audits.activityLog, 'record').mockRejectedValueOnce(new Error('activity log down'));

    await expect(assign(luis.userId)).rejects.toThrow('activity log down');
    expect(parts()[ana.userId]).toBe('lead_auditor');

    expect((await assign(luis.userId)).ok).toBe(true);
    expect(parts()).toEqual({ [ana.userId]: 'auditor', [luis.userId]: 'lead_auditor' });
    expect(audits.store.activityEntries).toHaveLength(1);
  });
});
