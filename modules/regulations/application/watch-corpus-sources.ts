import type { FetchFailure, ParseFailure } from './ports.ts';
import { type IngestDeps, ingestCorpusSource } from './ingest-corpus-source.ts';

export type WatchReport =
  | { code: string; status: 'unchanged' | 'created'; versionId: string }
  | { code: string; status: 'failed'; error: string; failure?: FetchFailure | ParseFailure };

// Downloads every source again; a changed text becomes a candidate for the operator, never a
// replacement. One source failing does not stop the others.
export async function watchCorpusSources(deps: IngestDeps): Promise<WatchReport[]> {
  const report: WatchReport[] = [];
  for (const source of await deps.corpus.listSources()) {
    const result = await ingestCorpusSource(deps, { code: source.code });
    if (result.ok) {
      report.push({
        code: source.code,
        status: result.value.status,
        versionId: result.value.versionId,
      });
    } else {
      report.push({
        code: source.code,
        status: 'failed',
        error: result.error,
        ...('failure' in result ? { failure: result.failure } : {}),
      });
    }
  }
  return report;
}
