import { describe, expect, it } from 'vitest';
import { plantCandidates, regulationText, testSources } from './testing/index.ts';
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
});
