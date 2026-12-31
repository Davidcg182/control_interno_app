import { describe, expect, it } from 'vitest';
import { setAuditRegulations } from './set-audit-regulations.ts';
import {
  createInMemoryAudits,
  plantAudit,
  plantAuditor,
  plantHead,
} from './testing/in-memory-audits.ts';

describe('setAuditRegulations', () => {
  const setup = async () => {
    const audits = createInMemoryAudits();
    const ana = plantAuditor(audits);
    const head = plantHead(audits, { entityId: ana.entityId });
    const auditId = await plantAudit(audits, { head, lead: ana });
    audits.store.activityEntries.length = 0;
    return { audits, ana, auditId };
  };

  it('saves the chosen national norms, sorted and without repeats, and records it (CA7)', async () => {
    const { audits, ana, auditId } = await setup();

    const result = await setAuditRegulations(audits, {
      actor: ana,
      auditId,
      codes: ['LEY-87-1993', 'DEC-1083-2015', 'LEY-87-1993'],
      correlationId: 'req-0123456789',
    });

    expect(result).toEqual({
      ok: true,
      value: { selected: ['DEC-1083-2015', 'LEY-87-1993'], changed: true },
    });
    expect(audits.store.selections).toEqual([
      { entityId: ana.entityId, auditId, codes: ['DEC-1083-2015', 'LEY-87-1993'] },
    ]);
    expect(audits.store.activityEntries).toEqual([
      {
        id: expect.any(String) as unknown,
        entityId: ana.entityId,
        recordedBy: ana.userId,
        origin: 'user',
        action: 'audits:audit:regulations_updated',
        subject: { type: 'audit', id: auditId },
        correlationId: 'req-0123456789',
      },
    ]);
  });

  it('replaces the previous choice, and neither writes nor records when nothing changed', async () => {
    const { audits, ana, auditId } = await setup();
    await setAuditRegulations(audits, { actor: ana, auditId, codes: ['LEY-87-1993'] });

    const same = await setAuditRegulations(audits, { actor: ana, auditId, codes: ['LEY-87-1993'] });
    const cleared = await setAuditRegulations(audits, { actor: ana, auditId, codes: [] });

    expect(same).toEqual({ ok: true, value: { selected: ['LEY-87-1993'], changed: false } });
    expect(cleared).toEqual({ ok: true, value: { selected: [], changed: true } });
    expect(audits.store.selections).toEqual([{ entityId: ana.entityId, auditId, codes: [] }]);
    expect(audits.store.activityEntries).toHaveLength(2);
  });

  it('rejects codes that are not national norms in force today, listing them, and saves nothing', async () => {
    const { audits, ana, auditId } = await setup();

    const result = await setAuditRegulations(audits, {
      actor: ana,
      auditId,
      codes: ['LEY-87-1993', 'PR-EM-01', 'LEY-1-1900'],
    });

    expect(result).toEqual({
      ok: false,
      error: 'unknown_codes',
      codes: ['LEY-1-1900', 'PR-EM-01'],
    });
    expect(audits.store.selections).toEqual([]);
    expect(audits.store.activityEntries).toEqual([]);
    expect(audits.regulationsStore.availableAsOf).toEqual(['2026-12-12']);
  });

  it('rejects more than 50 codes', async () => {
    const { audits, ana, auditId } = await setup();
    const codes = Array.from({ length: 51 }, (_, i) => `LEY-${String(i + 1)}-2000`);

    expect(await setAuditRegulations(audits, { actor: ana, auditId, codes })).toEqual({
      ok: false,
      error: 'too_many_codes',
    });
  });

  it('lets the head choose the norms of an audit they take no part in', async () => {
    const { audits, ana, auditId } = await setup();
    const head = plantHead(audits, { entityId: ana.entityId });

    const result = await setAuditRegulations(audits, {
      actor: head,
      auditId,
      codes: ['LEY-87-1993'],
    });

    expect(result.ok).toBe(true);
    expect(audits.store.activityEntries.map((e) => e.recordedBy)).toEqual([head.userId]);
  });

  it('keeps who only reads every audit from editing it', async () => {
    const { audits, ana, auditId } = await setup();
    const head = plantHead(audits, { entityId: ana.entityId });
    const reader = {
      ...head,
      capabilities: head.capabilities.filter((c) => c !== 'audits:audit:update_all'),
    };

    expect(await setAuditRegulations(audits, { actor: reader, auditId, codes: [] })).toEqual({
      ok: false,
      error: 'forbidden',
    });
  });

  it('forbids an actor without audits:audit:update', async () => {
    const { audits, ana, auditId } = await setup();
    const actor = { ...ana, capabilities: ['audits:access', 'audits:audit:read'] };

    expect(await setAuditRegulations(audits, { actor, auditId, codes: [] })).toEqual({
      ok: false,
      error: 'forbidden',
    });
  });

  it.each([
    ['another user of the same entity', (entityId: string) => ({ entityId })],
    ['a user of another entity', () => ({})],
  ])('answers not_found to %s', async (_case, sameEntity) => {
    const { audits, ana, auditId } = await setup();
    const other = plantAuditor(audits, sameEntity(ana.entityId));

    expect(await setAuditRegulations(audits, { actor: other, auditId, codes: [] })).toEqual({
      ok: false,
      error: 'not_found',
    });
    expect(audits.store.selections).toEqual([]);
  });
});
