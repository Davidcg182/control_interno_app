import { describe, expect, it } from 'vitest';
import { approveCorpusVersion } from './approve-corpus-version.ts';
import { ingestCorpusSource } from './ingest-corpus-source.ts';
import { retireCorpusSource } from './retire-corpus-source.ts';
import { plantCandidates, regulationText, testSources } from './testing/index.ts';

const retirement = {
  code: 'LEY-87-1993',
  retiredFrom: '2027-01-01',
  retiredBy: 'Operador',
  note: 'Derogada',
};

async function setup({ approve = true } = {}) {
  const { regulations, versions } = await plantCandidates({
    ley87: regulationText({ '12': ['Funciones del auditor interno.'] }),
  });
  if (approve) {
    await approveCorpusVersion(regulations.deps, {
      versionId: versions.ley87 ?? '',
      effectiveFrom: '2026-12-09',
      approvedBy: 'Operador',
      note: 'Carga inicial',
    });
  }
  return {
    regulations,
    retire: (input: Partial<typeof retirement> = {}) =>
      retireCorpusSource(regulations.deps, { ...retirement, ...input }),
  };
}

describe('retireCorpusSource', () => {
  it('records the retirement with its date, who and why (CA6)', async () => {
    const { regulations, retire } = await setup();

    expect(await retire({ note: '  Derogada  ' })).toEqual({
      ok: true,
      value: { code: 'LEY-87-1993', retiredFrom: '2027-01-01', created: true },
    });
    expect(regulations.store.retirements).toEqual([
      {
        sourceId: regulations.store.sources[0]?.id,
        retiredFrom: '2027-01-01',
        retiredBy: 'Operador',
        note: 'Derogada',
      },
    ]);
  });

  it('answers the same retirement when repeated, and refuses a second one', async () => {
    const { regulations, retire } = await setup();
    await retire();

    expect(await retire()).toMatchObject({ ok: true, value: { created: false } });
    expect(await retire({ retiredFrom: '2027-02-01' })).toEqual({
      ok: false,
      error: 'already_retired',
    });
    expect(regulations.store.retirements).toHaveLength(1);
  });

  it('rejects an unknown source, a source never approved and a date not after its approval', async () => {
    const candidateOnly = await setup({ approve: false });
    const { retire } = await setup();

    expect(await retire({ code: 'LEY-80-1993' })).toEqual({ ok: false, error: 'source_not_found' });
    expect(await candidateOnly.retire()).toEqual({ ok: false, error: 'nothing_to_retire' });
    expect(await retire({ retiredFrom: '2026-12-09' })).toEqual({
      ok: false,
      error: 'retired_from_not_after_current',
    });
  });

  it('lets a later approval make the source effective again, never an earlier one', async () => {
    const { regulations, retire } = await setup();
    await retire();
    regulations.serve(testSources.ley87.url, regulationText({ '12': ['Texto restablecido.'] }));
    const second = await ingestCorpusSource(regulations.deps, { code: 'LEY-87-1993' });
    if (!second.ok) throw new Error(second.error);
    const approve = (effectiveFrom: string) =>
      approveCorpusVersion(regulations.deps, {
        versionId: second.value.versionId,
        effectiveFrom,
        approvedBy: 'Operador',
        note: 'Restablecida',
      });

    expect(await approve('2026-12-31')).toEqual({
      ok: false,
      error: 'effective_from_not_after_current',
    });
    expect(await approve('2027-06-01')).toMatchObject({ ok: true });
  });
});
