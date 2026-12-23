import { describe, expect, it } from 'vitest';
import { approveCorpusVersion } from './approve-corpus-version.ts';
import { ingestCorpusSource } from './ingest-corpus-source.ts';
import { retireCorpusSource } from './retire-corpus-source.ts';
import { newId } from '@app/kernel/id';
import { plantCandidates, regulationText, testOperator, testSources } from './testing/index.ts';

const retirement = {
  code: 'LEY-87-1993',
  retiredFrom: '2027-01-01',
  note: 'Derogada',
  correlationId: 'req-0123456789',
};

async function setup({ approve = true } = {}) {
  const { regulations, versions } = await plantCandidates({
    ley87: regulationText({ '12': ['Funciones del auditor interno.'] }),
  });
  if (approve) {
    await approveCorpusVersion(regulations.deps, {
      actor: testOperator,
      versionId: versions.ley87 ?? '',
      effectiveFrom: '2026-12-09',
      note: 'Carga inicial',
    });
  }
  return {
    regulations,
    retire: (input: Partial<Parameters<typeof retireCorpusSource>[1]> = {}) =>
      retireCorpusSource(regulations.deps, {
        actor: testOperator,
        retirementId: newId(),
        ...retirement,
        ...input,
      }),
  };
}

describe('retireCorpusSource', () => {
  it('records the retirement with its date, who and why, and in the activity log (CA9, CA10)', async () => {
    const { regulations, retire } = await setup();
    const retirementId = newId();

    expect(await retire({ retirementId, note: '  Derogada  ' })).toEqual({
      ok: true,
      value: { code: 'LEY-87-1993', retiredFrom: '2027-01-01' },
    });
    expect(regulations.store.retirements).toEqual([
      {
        sourceId: regulations.store.sources[0]?.id,
        retiredFrom: '2027-01-01',
        retiredBy: testOperator.displayName,
        retiredByUserId: testOperator.userId,
        note: 'Derogada',
      },
    ]);
    expect(regulations.activityOf('regulations:source:retired')).toEqual([
      {
        id: retirementId,
        entityId: testOperator.entityId,
        recordedBy: testOperator.userId,
        origin: 'user',
        action: 'regulations:source:retired',
        subject: { type: 'corpus_source', id: regulations.store.sources[0]?.id },
        correlationId: 'req-0123456789',
      },
    ]);
  });

  it('answers the same retirement when repeated, and refuses a second one', async () => {
    const { regulations, retire } = await setup();
    const retirementId = newId();
    regulations.activityLogFails();
    await expect(retire({ retirementId })).rejects.toThrow();

    expect((await retire({ retirementId })).ok).toBe(true);
    expect((await retire({ retirementId })).ok).toBe(true);
    expect(regulations.activityOf('regulations:source:retired')).toHaveLength(1);
    expect(await retire({ retiredFrom: '2027-02-01' })).toEqual({
      ok: false,
      error: 'already_retired',
    });
    expect(regulations.store.retirements).toHaveLength(1);
  });

  it('answers already_retired when another retirement wins the race', async () => {
    const { regulations, retire } = await setup();
    const { corpus } = regulations.deps;
    const saveRetirement = corpus.saveRetirement.bind(corpus);
    corpus.saveRetirement = async (requested) => {
      await saveRetirement({ ...requested, retiredFrom: '2027-03-01' });
      return saveRetirement(requested);
    };

    expect(await retire()).toEqual({ ok: false, error: 'already_retired' });
    expect(regulations.activityOf('regulations:source:retired')).toEqual([]);
  });

  it('refuses who has not the capability, storing nothing', async () => {
    const { regulations, retire } = await setup();

    expect(await retire({ actor: { ...testOperator, capabilities: [] } })).toEqual({
      ok: false,
      error: 'forbidden',
    });
    expect(regulations.store.retirements).toEqual([]);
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
        actor: testOperator,
        versionId: second.value.versionId,
        effectiveFrom,
        note: 'Restablecida',
      });

    expect(await approve('2026-12-31')).toEqual({
      ok: false,
      error: 'effective_from_not_after_current',
    });
    expect(await approve('2027-06-01')).toMatchObject({ ok: true });
  });
});
