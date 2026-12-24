import {
  type IngestionFailure,
  ingestionFailures,
  ingestionTimeLimitMs,
  type RegulationIngestion,
} from '../domain/regulation-ingestion.ts';
import { ingestCorpusFile, type IngestCorpusFileResult } from './ingest-corpus-file.ts';
import { type IngestDeps, ingestCorpusSource, type IngestResult } from './ingest-corpus-source.ts';
import type {
  DocumentLayoutReader,
  IngestionJob,
  IngestionResult,
  RegulationIngestionRepository,
} from './ports.ts';

export interface RunIngestionDeps extends IngestDeps {
  ingestions: RegulationIngestionRepository;
  reader: DocumentLayoutReader;
}

// Without an actor: who asked for it was authorized in requestIngestion. An ingestion already
// closed is left alone, so running the same job twice is harmless.
export async function runIngestion(deps: RunIngestionDeps, job: IngestionJob): Promise<void> {
  const ingestion = await deps.ingestions.find(job.entityId, job.ingestionId);
  if (ingestion?.status !== 'running') return;
  const finish = (result: ResultWithoutDate) =>
    deps.ingestions.finish(job.entityId, job.ingestionId, {
      ...result,
      finishedAt: deps.now().toISOString(),
    });
  try {
    await finish(resultOf(await ingest(deps, ingestion)));
  } catch (error) {
    await finish({ status: 'failed', failure: 'unexpected' });
    throw error;
  }
}

type ResultWithoutDate =
  | Omit<Extract<IngestionResult, { status: 'failed' }>, 'finishedAt'>
  | Omit<Extract<IngestionResult, { versionId: string }>, 'finishedAt'>;

async function ingest(deps: RunIngestionDeps, ingestion: RegulationIngestion) {
  const source = (await deps.corpus.listSources()).find((s) => s.id === ingestion.sourceId);
  if (!source) throw new Error('The source of the ingestion does not exist');
  const signal = timeLeft(ingestion, deps.now());
  const { file, articlePrefixes } = ingestion;
  if (!file) {
    const input = { code: source.code, ...(articlePrefixes ? { articlePrefixes } : {}) };
    return ingestCorpusSource(deps, input, signal);
  }
  const bytes = await deps.rawSources.get(file.rawObjectKey);
  if (!bytes) throw new Error('The stored file of the ingestion does not exist');
  return ingestCorpusFile(deps, { code: source.code, ...file, bytes }, signal);
}

function timeLeft({ startedAt }: RegulationIngestion, now: Date): AbortSignal {
  const left = Date.parse(startedAt) + ingestionTimeLimitMs - now.getTime();
  return left > 0 ? AbortSignal.timeout(left) : AbortSignal.abort();
}

const stepOf = { fetch_failed: 'fetch', parse_failed: 'parse', read_failed: 'read' } as const;

function resultOf(result: IngestResult | IngestCorpusFileResult): ResultWithoutDate {
  if (result.ok) {
    return { status: result.value.status, versionId: result.value.versionId };
  }
  const reason = 'failure' in result ? `${stepOf[result.error]}_${result.failure}` : result.error;
  return {
    status: 'failed',
    failure: isFailure(reason) ? reason : 'unexpected',
    ...('missingArticles' in result ? { missingArticles: result.missingArticles } : {}),
  };
}

const isFailure = (reason: string): reason is IngestionFailure =>
  (ingestionFailures as readonly string[]).includes(reason);
