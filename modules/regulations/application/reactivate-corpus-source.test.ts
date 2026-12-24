import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { approveCorpusVersion } from './approve-corpus-version.ts';
import { listAvailableRegulations } from './list-regulations.ts';
import { reactivateCorpusSource } from './reactivate-corpus-source.ts';
import { retireCorpusSource } from './retire-corpus-source.ts';
import { plantCandidates, regulationText, testOperator } from './testing/index.ts';

const code = 'LEY-87-1993';

async function setup({ retiredFrom = '2027-01-01' }: { retiredFrom?: string | null } = {}) {
  const { regulations, versions } = await plantCandidates({
    ley87: regulationText({ '12': ['Funciones del auditor interno.'] }),
  });
  const versionId = versions.ley87 ?? '';
  await approveCorpusVersion(regulations.deps, {
    actor: testOperator,
    versionId,
    effectiveFrom: '2026-12-09',
    note: 'Carga inicial',
  });
  const retire = (date: string) =>
    retireCorpusSource(regulations.deps, {
      actor: testOperator,
      retirementId: newId(),
      code,
      retiredFrom: date,
      note: 'Derogada',
    });
  if (retiredFrom) await retire(retiredFrom);
  return {
    regulations,
    versionId,
    retire,
    reactivate: (input: Partial<Parameters<typeof reactivateCorpusSource>[1]> = {}) =>
      reactivateCorpusSource(regulations.deps, {
        actor: testOperator,
        reactivationId: newId(),
        code,
        effectiveFrom: '2027-03-01',
        note: 'Se retiró por error',
        correlationId: 'req-0123456789',
        ...input,
      }),
    inForceOn: async (asOf: string) => {
      const listed = await listAvailableRegulations(regulations.deps, { asOf });
      return listed.ok && listed.value.some((r) => r.code === code);
    },
  };
}

describe('reactivateCorpusSource', () => {
  it('approves again its last version from the date, without loading it (CA13)', async () => {
    const s = await setup();
    const calls = s.regulations.store.embeddingCalls;
    const reactivationId = newId();

    expect(await s.reactivate({ reactivationId, note: ' Se retiró por error ' })).toEqual({
      ok: true,
      value: { code, effectiveFrom: '2027-03-01' },
    });

    expect(s.regulations.store.approvals.at(-1)).toEqual({
      versionId: s.versionId,
      sourceId: s.regulations.store.sources[0]?.id,
      effectiveFrom: '2027-03-01',
      approvedBy: testOperator.displayName,
      approvedByUserId: testOperator.userId,
      note: 'Se retiró por error',
    });
    expect(s.regulations.store.embeddingCalls).toBe(calls);
    expect(s.regulations.store.versions).toHaveLength(1);
    expect(await s.inForceOn('2026-12-31')).toBe(true);
    expect(await s.inForceOn('2027-02-28')).toBe(false);
    expect(await s.inForceOn('2027-03-01')).toBe(true);
    expect(s.regulations.activityOf('regulations:source:reactivated')).toEqual([
      {
        id: reactivationId,
        entityId: testOperator.entityId,
        recordedBy: testOperator.userId,
        origin: 'user',
        action: 'regulations:source:reactivated',
        subject: { type: 'corpus_source', id: s.regulations.store.sources[0]?.id },
        correlationId: 'req-0123456789',
      },
    ]);
  });

  it('answers the same reactivation when repeated, and refuses a second one (CA15)', async () => {
    const s = await setup();
    const reactivationId = newId();
    s.regulations.activityLogFails();
    await expect(s.reactivate({ reactivationId })).rejects.toThrow();

    expect((await s.reactivate({ reactivationId })).ok).toBe(true);
    expect((await s.reactivate({ reactivationId })).ok).toBe(true);

    expect(s.regulations.store.approvals).toHaveLength(2);
    expect(s.regulations.activityOf('regulations:source:reactivated')).toHaveLength(1);
    expect(await s.reactivate({ effectiveFrom: '2027-04-01' })).toEqual({
      ok: false,
      error: 'not_retired',
    });
  });

  it('refuses a norm in force, also on the date of its approval', async () => {
    const s = await setup({ retiredFrom: null });

    expect(await s.reactivate()).toEqual({ ok: false, error: 'not_retired' });
    expect(await s.reactivate({ effectiveFrom: '2026-12-09' })).toEqual({
      ok: false,
      error: 'not_retired',
    });
  });

  it('takes effect after the retirement, also one still to come', async () => {
    const s = await setup({ retiredFrom: '2028-01-01' });

    for (const effectiveFrom of ['2027-03-01', '2028-01-01']) {
      expect(await s.reactivate({ effectiveFrom })).toEqual({
        ok: false,
        error: 'effective_from_not_after_current',
      });
    }
    expect((await s.reactivate({ effectiveFrom: '2028-01-02' })).ok).toBe(true);
  });

  it('can be retired and reactivated again', async () => {
    const s = await setup();
    await s.reactivate();

    expect((await s.retire('2027-06-01')).ok).toBe(true);
    expect((await s.reactivate({ effectiveFrom: '2027-07-01' })).ok).toBe(true);

    expect(await s.inForceOn('2027-06-15')).toBe(false);
    expect(await s.inForceOn('2027-07-01')).toBe(true);
  });

  it('answers not_retired when another reactivation wins the race', async () => {
    const s = await setup();
    const { corpus } = s.regulations.deps;
    const saveReactivation = corpus.saveReactivation.bind(corpus);
    corpus.saveReactivation = async (requested) => {
      await saveReactivation({ ...requested, effectiveFrom: '2027-05-01' });
      return saveReactivation(requested);
    };

    expect(await s.reactivate()).toEqual({ ok: false, error: 'not_retired' });
    expect(s.regulations.activityOf('regulations:source:reactivated')).toEqual([]);
  });

  it.each([
    ['forbidden', { actor: { ...testOperator, capabilities: [] } }],
    ['source_not_found', { code: 'LEY-80-1993' }],
    ['not_retired', { code: 'DEC-1083-2015' }],
    ['invalid_effective_date', { effectiveFrom: '2027-02-30' }],
    ['invalid_note', { note: ' ' }],
  ] as const)('rejects %s, storing nothing', async (error, input) => {
    const s = await setup();

    expect(await s.reactivate(input)).toEqual({ ok: false, error });
    expect(s.regulations.store.approvals).toHaveLength(1);
  });
});
