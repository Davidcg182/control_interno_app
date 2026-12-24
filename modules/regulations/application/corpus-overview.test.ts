import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { addCorpusSource } from './add-corpus-source.ts';
import { approveCorpusVersion } from './approve-corpus-version.ts';
import { getCorpusOverview } from './corpus-overview.ts';
import { dismissCorpusVersion } from './dismiss-corpus-version.ts';
import { ingestCorpusFile } from './ingest-corpus-file.ts';
import { ingestCorpusSource } from './ingest-corpus-source.ts';
import { reactivateCorpusSource } from './reactivate-corpus-source.ts';
import { requestIngestion } from './request-ingestion.ts';
import { retireCorpusSource } from './retire-corpus-source.ts';
import { runIngestion } from './run-ingestion.ts';
import {
  guideLines,
  layoutBytes,
  plantCandidates,
  regulationText,
  testGuide,
  testGuideFile,
  testOperator,
} from './testing/index.ts';

const law = 'LEY-87-1993';
const today = '2026-12-09';

async function setup() {
  const { regulations, versions } = await plantCandidates({
    ley87: regulationText({ '12': ['Funciones:', 'a) Planear;'] }),
  });
  const versionId = versions.ley87 ?? '';
  const overview = async (asOf = today) => {
    const result = await getCorpusOverview(
      { ...regulations.deps, today: () => asOf },
      { actor: testOperator },
    );
    if (!result.ok) throw new Error(result.error);
    return result.value;
  };
  return {
    regulations,
    versionId,
    approve: (effectiveFrom = today) =>
      approveCorpusVersion(regulations.deps, {
        actor: testOperator,
        versionId,
        effectiveFrom,
        note: 'Carga inicial',
      }),
    overview,
    law: async (asOf?: string) => (await overview(asOf)).find((s) => s.code === law),
  };
}

describe('getCorpusOverview', () => {
  it('lists every source by code; one with only a candidate is not effective (CA3)', async () => {
    const s = await setup();

    const sources = await s.overview();

    expect(sources.map((source) => [source.code, source.state])).toEqual([
      ['DEC-1083-2015', { status: 'none' }],
      ['DEC-648-2017', { status: 'none' }],
      [law, { status: 'none' }],
    ]);
    expect(sources[2]).toMatchObject({
      title: 'Ley 87 de 1993',
      kind: 'law',
      approvals: [],
      retirements: [],
      candidates: [
        {
          versionId: s.versionId,
          retrievedAt: '2026-12-09T15:00:00.000Z',
          articleCount: 1,
          chunkCount: 2,
          indexableCount: 2,
        },
      ],
    });
  });

  it('tells effective from scheduled, with who approved and why', async () => {
    const s = await setup();
    await s.approve('2027-01-01');

    expect(await s.law()).toMatchObject({
      state: { status: 'scheduled', versionId: s.versionId, effectiveFrom: '2027-01-01' },
      candidates: [],
      approvals: [
        {
          versionId: s.versionId,
          effectiveFrom: '2027-01-01',
          approvedBy: testOperator.displayName,
          note: 'Carga inicial',
        },
      ],
    });
    expect((await s.law('2027-01-01'))?.state).toEqual({
      status: 'effective',
      versionId: s.versionId,
      effectiveFrom: '2027-01-01',
    });
  });

  it('keeps a norm effective until the date of its retirement (CA9)', async () => {
    const s = await setup();
    await s.approve();
    await retireCorpusSource(s.regulations.deps, {
      actor: testOperator,
      retirementId: newId(),
      code: law,
      retiredFrom: '2027-01-01',
      note: 'Derogada',
    });

    expect((await s.law('2026-12-31'))?.state.status).toBe('effective');
    expect(await s.law('2027-01-01')).toMatchObject({
      state: { status: 'retired', retiredFrom: '2027-01-01' },
      retirements: [
        { retiredFrom: '2027-01-01', retiredBy: testOperator.displayName, note: 'Derogada' },
      ],
    });
  });

  it('shows a reactivated norm in force again, with the same version twice in its history (CA13)', async () => {
    const s = await setup();
    await s.approve();
    await retireCorpusSource(s.regulations.deps, {
      actor: testOperator,
      retirementId: newId(),
      code: law,
      retiredFrom: '2027-01-01',
      note: 'Derogada',
    });
    await reactivateCorpusSource(s.regulations.deps, {
      actor: testOperator,
      reactivationId: newId(),
      code: law,
      effectiveFrom: '2027-03-01',
      note: 'Se retiró por error',
    });

    expect((await s.law('2027-02-28'))?.state).toEqual({
      status: 'retired',
      retiredFrom: '2027-01-01',
    });
    expect(await s.law('2027-03-01')).toMatchObject({
      state: { status: 'effective', versionId: s.versionId, effectiveFrom: '2027-03-01' },
      approvals: [
        { versionId: s.versionId, effectiveFrom: today, note: 'Carga inicial' },
        { versionId: s.versionId, effectiveFrom: '2027-03-01', note: 'Se retiró por error' },
      ],
      retirements: [{ retiredFrom: '2027-01-01' }],
    });
  });

  it('shows the scope of the last version nobody dismissed (CA8, CA12)', async () => {
    const s = await setup();
    await s.approve();
    expect((await s.law())?.articlePrefixes).toEqual([]);

    const narrower = await ingestCorpusSource(s.regulations.deps, {
      code: law,
      articlePrefixes: ['12'],
    });
    if (!narrower.ok) throw new Error(narrower.error);

    expect((await s.law())?.articlePrefixes).toEqual(['12']);
    await dismissCorpusVersion(s.regulations.deps, {
      actor: testOperator,
      versionId: narrower.value.versionId,
      note: 'No',
    });
    expect((await s.law())?.articlePrefixes).toEqual([]);
  });

  it('names the articles the last ingestion did not find (CA9)', async () => {
    const s = await setup();
    const ingestionId = newId();
    await requestIngestion(s.regulations.deps, {
      actor: testOperator,
      ingestionId,
      code: law,
      articlePrefixes: ['12', '99'],
    });
    await runIngestion(s.regulations.deps, { entityId: testOperator.entityId, ingestionId });

    expect((await s.law())?.lastIngestion).toMatchObject({
      failure: 'no_articles_in_scope',
      missingArticles: ['99'],
    });
  });

  it('leaves out a dismissed candidate (CA8)', async () => {
    const s = await setup();
    await dismissCorpusVersion(s.regulations.deps, {
      actor: testOperator,
      versionId: s.versionId,
      note: 'Mal leída',
    });

    expect((await s.law())?.candidates).toEqual([]);
  });

  it('shows the last ingestion, and as interrupted the one left running (CA4, CA6)', async () => {
    const s = await setup();
    const ingestionId = newId();
    await requestIngestion(s.regulations.deps, { actor: testOperator, ingestionId, code: law });

    const running = await s.law();
    s.regulations.passMinutes(15);
    const interrupted = await s.law();

    expect(running?.lastIngestion).toEqual({
      id: ingestionId,
      status: 'running',
      startedAt: '2026-12-09T15:00:00.000Z',
    });
    expect(interrupted?.lastIngestion).toMatchObject({
      status: 'failed',
      failure: 'interrupted',
    });
  });

  it('shows the version of a guide, in its candidate and in the last one loaded', async () => {
    const s = await setup();
    await addCorpusSource(s.regulations.deps, {
      actor: testOperator,
      sourceId: newId(),
      ...testGuide,
    });
    await ingestCorpusFile(s.regulations.deps, {
      code: testGuide.code,
      ...testGuideFile,
      bytes: layoutBytes(guideLines, 114),
    });

    expect((await s.overview()).find((source) => source.code === testGuide.code)).toMatchObject({
      loadedOfficialVersion: '5',
      candidates: [{ officialVersion: '5', sourceFile: testGuideFile.sourceFile, pageCount: 114 }],
    });
  });

  it('refuses who cannot read the corpus', async () => {
    const { regulations } = await setup();

    expect(
      await getCorpusOverview(
        { ...regulations.deps, today: () => today },
        { actor: { ...testOperator, capabilities: [] } },
      ),
    ).toEqual({ ok: false, error: 'forbidden' });
  });
});
