import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { addCorpusSource } from './add-corpus-source.ts';
import { ingestCorpusFile } from './ingest-corpus-file.ts';
import { ingestCorpusSource } from './ingest-corpus-source.ts';
import {
  guideLines,
  layoutBytes,
  plantCandidates,
  regulationText,
  testGuide,
  testGuideFile,
  testSources,
  testOperator,
} from './testing/index.ts';
import { watchCorpusSources } from './watch-corpus-sources.ts';

describe('watchCorpusSources', () => {
  it('reports each source and keeps going after one fails', async () => {
    const { regulations, versions } = await plantCandidates({
      ley87: regulationText({ '12': ['Funciones.'] }),
      dec1083: regulationText({ '2.2.21.4.9': ['Informes.'] }),
      dec648: regulationText({ '19': ['Vigencia.'] }),
    });
    regulations.fetchFails(testSources.dec1083.url, 'timeout');
    regulations.serve(testSources.dec648.url, regulationText({ '19': ['Vigencia modificada.'] }));

    const report = await watchCorpusSources(regulations.deps);

    expect(report).toEqual([
      { code: 'LEY-87-1993', status: 'unchanged', versionId: versions.ley87 },
      { code: 'DEC-1083-2015', status: 'failed', error: 'fetch_failed', failure: 'timeout' },
      { code: 'DEC-648-2017', status: 'created', versionId: expect.any(String) as unknown },
    ]);
    expect(regulations.store.versions).toHaveLength(4);
  });

  it('keeps the scope of the last version of each source (CA12)', async () => {
    const { regulations } = await plantCandidates({
      ley87: regulationText({ '5': ['Campo.'], '12': ['Funciones.'] }),
    });
    const { code, url } = testSources.ley87;
    const scoped = await ingestCorpusSource(regulations.deps, { code, articlePrefixes: ['5'] });
    if (!scoped.ok) throw new Error(scoped.error);

    const [same] = await watchCorpusSources(regulations.deps);
    regulations.serve(url, regulationText({ '5': ['Campo nuevo.'], '12': ['Funciones.'] }));
    await watchCorpusSources(regulations.deps);

    expect(same).toEqual({ code, status: 'unchanged', versionId: scoped.value.versionId });
    expect(regulations.store.versions.at(-1)?.articlePrefixes).toEqual(['5']);
  });

  it('reports a guide for manual review with its URL and last version, without downloading it', async () => {
    const { regulations, versions } = await plantCandidates({
      ley87: regulationText({ '12': ['Funciones.'] }),
    });
    await addCorpusSource(regulations.deps, {
      actor: testOperator,
      sourceId: newId(),
      ...testGuide,
    });
    const before = await watchCorpusSources(regulations.deps);
    const ingested = await ingestCorpusFile(regulations.deps, {
      code: testGuide.code,
      ...testGuideFile,
      bytes: layoutBytes(guideLines),
    });
    if (!ingested.ok) throw new Error(ingested.error);

    const report = await watchCorpusSources(regulations.deps);

    expect(before.at(-1)).toEqual({
      code: testGuide.code,
      status: 'manual_review',
      url: testGuide.url,
    });
    expect(report).toEqual([
      { code: 'LEY-87-1993', status: 'unchanged', versionId: versions.ley87 },
      { code: 'DEC-1083-2015', status: 'failed', error: 'fetch_failed', failure: 'http_status' },
      { code: 'DEC-648-2017', status: 'failed', error: 'fetch_failed', failure: 'http_status' },
      {
        code: testGuide.code,
        status: 'manual_review',
        url: testGuide.url,
        versionId: ingested.value.versionId,
        officialVersion: '5',
      },
    ]);
  });
});
