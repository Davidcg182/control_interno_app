import { newId } from '@app/kernel/id';
import { describe, expect, it, vi } from 'vitest';
import { createAudit } from './create-audit.ts';
import { createInMemoryAudits, plantAuditor } from './testing/in-memory-audits.ts';

describe('createAudit', () => {
  const setup = () => {
    const audits = createInMemoryAudits();
    const ana = plantAuditor(audits);
    const create = (input: { title?: string; auditId?: string; actor?: typeof ana } = {}) =>
      createAudit(audits, {
        actor: input.actor ?? ana,
        auditId: input.auditId ?? newId(),
        title: input.title ?? 'Auditoría al proceso de contratación',
        correlationId: 'req-0123456789',
      });
    return { audits, ana, create };
  };

  it('creates an internal control audit led by the actor and records it in the activity log', async () => {
    const { audits, ana, create } = setup();
    const auditId = newId();

    const result = await create({ auditId, title: '  Auditoría al proceso de contratación  ' });

    expect(result).toEqual({
      ok: true,
      value: {
        id: auditId,
        title: 'Auditoría al proceso de contratación',
        type: 'internal_control',
        role: 'lead_auditor',
        createdAt: expect.any(Date) as Date,
        canManageParticipants: true,
      },
    });
    expect(audits.store.participants).toEqual([
      { auditId, entityId: ana.entityId, userId: ana.userId, role: 'lead_auditor' },
    ]);
    expect(audits.store.activityEntries).toEqual([
      {
        id: auditId,
        entityId: ana.entityId,
        recordedBy: ana.userId,
        origin: 'user',
        action: 'audits:audit:created',
        subject: { type: 'audit', id: auditId },
        correlationId: 'req-0123456789',
      },
    ]);
  });

  it.each([
    ['too short after trimming', '  ab  '],
    ['too long', 'a'.repeat(201)],
  ])('rejects a title %s and stores nothing', async (_case, title) => {
    const { audits, create } = setup();

    expect(await create({ title })).toEqual({ ok: false, error: 'invalid_title' });
    expect(audits.store.audits).toEqual([]);
    expect(audits.store.activityEntries).toEqual([]);
  });

  it('accepts titles of 3 and 200 characters', async () => {
    const { create } = setup();

    expect((await create({ title: 'abc' })).ok).toBe(true);
    expect((await create({ title: 'a'.repeat(200) })).ok).toBe(true);
  });

  it('forbids an actor without audits:audit:create and stores or records nothing', async () => {
    const { audits, ana, create } = setup();

    const result = await create({ actor: { ...ana, capabilities: ['audits:access'] } });

    expect(result).toEqual({ ok: false, error: 'forbidden' });
    expect(audits.store.audits).toEqual([]);
    expect(audits.store.participants).toEqual([]);
    expect(audits.store.activityEntries).toEqual([]);
  });

  it('keeps one audit, one participant and one entry when called twice with the same id', async () => {
    const { audits, create } = setup();
    const auditId = newId();

    const first = await create({ auditId });
    const second = await create({ auditId });

    expect(second).toEqual(first);
    expect(audits.store.audits).toHaveLength(1);
    expect(audits.store.participants).toHaveLength(1);
    expect(audits.store.activityEntries).toHaveLength(1);
  });

  it('fails when the activity log fails, and a retry with the same id completes it once', async () => {
    const { audits, create } = setup();
    const auditId = newId();
    vi.spyOn(audits.activityLog, 'record').mockRejectedValueOnce(new Error('activity log down'));

    await expect(create({ auditId })).rejects.toThrow('activity log down');
    const retried = await create({ auditId });

    expect(retried.ok).toBe(true);
    expect(audits.store.audits).toHaveLength(1);
    expect(audits.store.participants).toHaveLength(1);
    expect(audits.store.activityEntries).toHaveLength(1);
  });
});
