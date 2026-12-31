import { describe, expect, it } from 'vitest';
import { searchAuditSources } from './search-audit-sources.ts';
import { changeAuditRegulations } from './change-audit-regulations.ts';
import {
  createInMemoryAudits,
  plantAudit,
  plantAuditor,
  plantHead,
} from './testing/in-memory-audits.ts';

describe('searchAuditSources', () => {
  const setup = async () => {
    const audits = createInMemoryAudits();
    const ana = plantAuditor(audits);
    const head = plantHead(audits, { entityId: ana.entityId });
    const auditId = await plantAudit(audits, { head, lead: ana });
    return { audits, ana, auditId };
  };

  it('searches the chosen norms and the documents of the entity, as of today (CA8)', async () => {
    const { audits, ana, auditId } = await setup();
    await changeAuditRegulations(audits, { actor: ana, auditId, add: ['LEY-87-1993'], remove: [] });

    const result = await searchAuditSources(audits, {
      actor: ana,
      auditId,
      query: 'control interno',
    });

    expect(result.ok && result.value.outcome).toBe('source');
    expect(audits.regulationsStore.searches).toEqual([
      {
        entityId: ana.entityId,
        query: 'control interno',
        asOf: '2026-12-12',
        codes: ['LEY-87-1993'],
      },
    ]);
  });

  it('answers none_selected for an audit without chosen norms (CA8)', async () => {
    const { audits, ana, auditId } = await setup();

    expect(
      await searchAuditSources(audits, { actor: ana, auditId, query: 'control interno' }),
    ).toEqual({
      ok: true,
      value: {
        outcome: 'no_source',
        reason: 'none_selected',
        explanation: expect.any(String) as unknown,
      },
    });
  });

  it('answers unavailable when the search does not answer', async () => {
    const { audits, ana, auditId } = await setup();
    audits.regulationsStore.down = true;

    expect(
      await searchAuditSources(audits, { actor: ana, auditId, query: 'control interno' }),
    ).toEqual({
      ok: false,
      error: 'unavailable',
    });
  });

  it('forbids without audits:audit:read and hides the audit from a non-participant', async () => {
    const { audits, ana, auditId } = await setup();
    const other = plantAuditor(audits);

    expect(
      await searchAuditSources(audits, {
        actor: { ...ana, capabilities: ['audits:access'] },
        auditId,
        query: 'x',
      }),
    ).toEqual({ ok: false, error: 'forbidden' });
    expect(await searchAuditSources(audits, { actor: other, auditId, query: 'x' })).toEqual({
      ok: false,
      error: 'not_found',
    });
    expect(audits.regulationsStore.searches).toEqual([]);
  });
});
