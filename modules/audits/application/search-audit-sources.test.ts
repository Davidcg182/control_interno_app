import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { createAudit } from './create-audit.ts';
import { searchAuditSources } from './search-audit-sources.ts';
import { setAuditRegulations } from './set-audit-regulations.ts';
import { createInMemoryAudits, plantAuditor } from './testing/in-memory-audits.ts';

describe('searchAuditSources', () => {
  const setup = async () => {
    const audits = createInMemoryAudits();
    const ana = plantAuditor(audits);
    const created = await createAudit(audits, {
      actor: ana,
      auditId: newId(),
      title: 'Contratación',
    });
    if (!created.ok) throw new Error(created.error);
    return { audits, ana, auditId: created.value.id };
  };

  it('searches the chosen norms and the documents of the entity, as of today (CA8)', async () => {
    const { audits, ana, auditId } = await setup();
    await setAuditRegulations(audits, { actor: ana, auditId, codes: ['LEY-87-1993'] });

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
