import { err, ok, type Result } from '@app/kernel/result';
import { normalizeArticlePrefixes } from '../domain/article-scope.ts';
import { checkFileVersion, type FileVersionError, rawObjectKey } from '../domain/corpus-version.ts';
import {
  type IngestionFile,
  isInterrupted,
  type RegulationIngestion,
} from '../domain/regulation-ingestion.ts';
import type { RegulationsActor } from './actor.ts';
import { sha256Hex } from './content-hash.ts';
import type {
  CorpusRepository,
  IngestionLauncher,
  RawSourceStore,
  RegulationIngestionRepository,
  RegulationsAccessPolicy,
  RegulationsActivityLog,
} from './ports.ts';
import { recordActivity } from './record-activity.ts';

export interface RequestIngestionInput {
  actor: RegulationsActor;
  ingestionId: string;
  code: string;
  // Only a guide brings its file; a law or decree is downloaded from its URL.
  file?: { officialVersion: string; sourceFile: string; bytes: Uint8Array };
  // Only of a law or decree. Without it, the source keeps the scope it has.
  articlePrefixes?: readonly string[];
  correlationId?: string;
}

export interface RequestIngestionDeps {
  corpus: CorpusRepository;
  ingestions: RegulationIngestionRepository;
  rawSources: RawSourceStore;
  launcher: IngestionLauncher;
  activityLog: RegulationsActivityLog;
  policy: RegulationsAccessPolicy;
  now: () => Date;
}

// Answers as soon as the ingestion is launched: loading a long norm outlives any HTTP request.
// Idempotent by ingestionId, so a retry completes the entry and the launch a failed one left out.
export async function requestIngestion(
  deps: RequestIngestionDeps,
  input: RequestIngestionInput,
): Promise<
  Result<
    { ingestionId: string },
    | FileVersionError
    | 'forbidden'
    | 'source_not_found'
    | 'source_needs_file'
    | 'source_needs_url'
    | 'not_a_pdf'
    | 'invalid_article_prefix'
    | 'ingestion_in_progress'
  >
> {
  const { actor, ingestionId, correlationId } = input;
  if (!deps.policy.can(actor, 'regulations:version:ingest')) return err('forbidden');
  const source = await deps.corpus.findSource(input.code);
  if (!source) return err('source_not_found');
  const scope = input.articlePrefixes && normalizeArticlePrefixes(input.articlePrefixes);
  if (scope && !scope.ok) return scope;
  if (scope && source.kind === 'guide') return err('invalid_article_prefix');
  if (source.kind === 'guide' && !input.file) return err('source_needs_file');
  if (source.kind !== 'guide' && input.file) return err('source_needs_url');
  const file = input.file ? await keepFile(deps, source.code, input.file) : ok(undefined);
  if (!file.ok) return file;

  const started = await startOnce(deps, {
    id: ingestionId,
    entityId: actor.entityId,
    sourceId: source.id,
    status: 'running',
    requestedBy: actor.userId,
    startedAt: deps.now().toISOString(),
    ...(file.value ? { file: file.value } : {}),
    ...(scope ? { articlePrefixes: scope.value } : {}),
  });
  if (!started) return err('ingestion_in_progress');

  await recordActivity(deps.activityLog, actor, {
    id: ingestionId,
    action: 'regulations:ingestion:requested',
    subject: { type: 'regulation_ingestion', id: ingestionId },
    correlationId,
  });
  if (started.status === 'running') {
    await deps.launcher.launch({ entityId: actor.entityId, ingestionId });
  }
  return ok({ ingestionId });
}

// Stored before the ingestion exists, so a running one always finds its bytes.
async function keepFile(
  deps: Pick<RequestIngestionDeps, 'rawSources'>,
  code: string,
  { bytes, ...named }: NonNullable<RequestIngestionInput['file']>,
): Promise<Result<IngestionFile, FileVersionError | 'not_a_pdf'>> {
  const checked = checkFileVersion(named);
  if (!checked.ok) return checked;
  if (new TextDecoder('latin1').decode(bytes.subarray(0, 5)) !== '%PDF-') return err('not_a_pdf');
  const key = rawObjectKey(code, await sha256Hex(bytes), 'pdf');
  await deps.rawSources.put(key, bytes);
  return ok({ ...checked.value, rawObjectKey: key });
}

async function startOnce(
  { ingestions, now }: Pick<RequestIngestionDeps, 'ingestions' | 'now'>,
  requested: RegulationIngestion,
): Promise<RegulationIngestion | null> {
  const { id, entityId, sourceId } = requested;
  const existing = await ingestions.find(entityId, id);
  if (existing) return existing;
  const latest = (await ingestions.latestBySource(entityId)).find((i) => i.sourceId === sourceId);
  if (latest && isInterrupted(latest, now())) {
    await ingestions.finish(entityId, latest.id, {
      status: 'failed',
      failure: 'interrupted',
      finishedAt: requested.startedAt,
    });
  }
  return (await ingestions.start(requested)) ? requested : null;
}
