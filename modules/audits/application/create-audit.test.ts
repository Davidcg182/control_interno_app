import { newId } from '@app/kernel/id';
import { describe, expect, it, vi } from 'vitest';
import { stepsOf } from '../domain/audit-steps.ts';
import { createAudit } from './create-audit.ts';
import { getAudit } from './get-audit.ts';
import {
  createInMemoryAudits,
  plantAssistant,
  plantAuditor,
  plantHead,
} from './testing/in-memory-audits.ts';

describe('createAudit', () => {
  const setup = () => {
    const audits = createInMemoryAudits();
    const head = plantHead(audits);
    const { entityId } = head;
    const ana = plantAuditor(audits, { entityId });
    const create = (
      input: { title?: string; auditId?: string; leadUserId?: string; actor?: typeof head } = {},
    ) =>
      createAudit(audits, {
        actor: input.actor ?? head,
        auditId: input.auditId ?? newId(),
        title: input.title ?? 'Auditoría al proceso de contratación',
        leadUserId: input.leadUserId ?? ana.userId,
        correlationId: 'req-0123456789',
      });
    const stored = () => [
      audits.store.audits.length,
      audits.store.participants.length,
      audits.store.activityEntries.length,
    ];
    return { audits, head, ana, create, stored };
  };

  it('creates the audit with the chosen lead as its only participant and records who leads it', async () => {
    const { audits, head, ana, create } = setup();
    const auditId = newId();

    const result = await create({ auditId, title: '  Auditoría al proceso de contratación  ' });

    expect(result).toEqual({
      ok: true,
      value: {
        id: auditId,
        title: 'Auditoría al proceso de contratación',
        type: 'internal_control',
        role: null,
        createdAt: expect.any(Date) as Date,
        canManageParticipants: true,
        canAssignLead: true,
        steps: stepsOf(0),
      },
    });
    expect(audits.store.participants).toEqual([
      { auditId, entityId: ana.entityId, userId: ana.userId, role: 'lead_auditor' },
    ]);
    expect(audits.store.activityEntries).toEqual([
      {
        id: auditId,
        entityId: head.entityId,
        recordedBy: head.userId,
        origin: 'user',
        action: 'audits:audit:created',
        subject: { type: 'audit', id: auditId },
        correlationId: 'req-0123456789',
        details: { leadUserId: ana.userId },
      },
    ]);
  });

  it('shows the audit to its lead, who cannot name another one', async () => {
    const { audits, ana, create } = setup();
    const auditId = newId();
    await create({ auditId });

    const seen = await getAudit(audits, { actor: ana, auditId });

    expect(seen.ok && [seen.value.role, seen.value.canAssignLead]).toEqual(['lead_auditor', false]);
  });

  it('lets the head lead the audit', async () => {
    const { head, create } = setup();

    const result = await create({ leadUserId: head.userId });

    expect(result.ok && result.value.role).toBe('lead_auditor');
  });

  it('answers the new audit to a creator who does not read every audit', async () => {
    const { head, create } = setup();
    const creator = {
      ...head,
      capabilities: head.capabilities.filter((c) => c !== 'audits:audit:read_all'),
    };

    const result = await create({ actor: creator });

    expect(result.ok && result.value.role).toBeNull();
  });

  it.each([
    ['too short after trimming', '  ab  '],
    ['too long', 'a'.repeat(201)],
  ])('rejects a title %s and stores nothing', async (_case, title) => {
    const { create, stored } = setup();

    expect(await create({ title })).toEqual({ ok: false, error: 'invalid_title' });
    expect(stored()).toEqual([0, 0, 0]);
  });

  it('accepts titles of 3 and 200 characters', async () => {
    const { create } = setup();

    expect((await create({ title: 'abc' })).ok).toBe(true);
    expect((await create({ title: 'a'.repeat(200) })).ok).toBe(true);
  });

  it.each([
    'an assistant',
    'a disabled auditor',
    // An invited user is not active yet, so the team never lists them.
    'someone not active in the team',
    'an auditor of another entity',
  ])('answers lead_not_assignable to %s and stores nothing', async (kind) => {
    const { audits, head, ana, create, stored } = setup();
    const { entityId } = head;
    const candidates: Record<string, () => string> = {
      'an assistant': () => plantAssistant(audits, { entityId }).userId,
      'a disabled auditor': () => {
        audits.disableMember(ana.userId);
        return ana.userId;
      },
      'someone not active in the team': () => newId(),
      'an auditor of another entity': () => plantAuditor(audits).userId,
    };

    const result = await create({ leadUserId: candidates[kind]?.() ?? '' });

    expect(result).toEqual({ ok: false, error: 'lead_not_assignable' });
    expect(stored()).toEqual([0, 0, 0]);
  });

  it('forbids an auditor, who lacks audits:audit:create, and stores or records nothing', async () => {
    const { ana, create, stored } = setup();

    expect(await create({ actor: ana })).toEqual({ ok: false, error: 'forbidden' });
    expect(stored()).toEqual([0, 0, 0]);
  });

  it('keeps one audit, one participant and one entry when called twice with the same id', async () => {
    const { create, stored } = setup();
    const auditId = newId();

    const first = await create({ auditId });
    const second = await create({ auditId });

    expect(second).toEqual(first);
    expect(stored()).toEqual([1, 1, 1]);
  });

  it('answers a retry even if the lead is no longer assignable', async () => {
    const { audits, ana, create, stored } = setup();
    const auditId = newId();
    await create({ auditId });
    audits.disableMember(ana.userId);

    expect((await create({ auditId })).ok).toBe(true);
    expect(stored()).toEqual([1, 1, 1]);
  });

  it('completes the log on a retry, also after the lead stopped being assignable', async () => {
    const { audits, ana, create, stored } = setup();
    const auditId = newId();
    vi.spyOn(audits.activityLog, 'record').mockRejectedValueOnce(new Error('activity log down'));

    await expect(create({ auditId })).rejects.toThrow('activity log down');
    audits.disableMember(ana.userId);
    const retried = await create({ auditId });

    expect(retried.ok).toBe(true);
    expect(stored()).toEqual([1, 1, 1]);
    expect(audits.store.activityEntries[0]?.details).toEqual({ leadUserId: ana.userId });
  });
});
