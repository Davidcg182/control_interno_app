import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { chunkRegulation, embeddingTextOf } from '../domain/chunking.ts';
import { rawObjectKey } from '../domain/corpus-version.ts';
import { sha256Hex } from './content-hash.ts';
import type {
  CorpusRepository,
  EmbeddingModel,
  FetchFailure,
  ParseFailure,
  RawSourceStore,
  RegulationParser,
  SourceFetcher,
  StoredChunk,
} from './ports.ts';
import { saveCandidate } from './save-candidate.ts';

export interface IngestDeps {
  corpus: CorpusRepository;
  fetcher: SourceFetcher;
  parser: RegulationParser;
  rawSources: RawSourceStore;
  embedder: EmbeddingModel;
  now: () => Date;
}

export type IngestOutcome =
  | { status: 'unchanged'; versionId: string }
  | {
      status: 'created';
      versionId: string;
      articleCount: number;
      chunkCount: number;
      indexableCount: number;
    };

export type IngestResult =
  | Result<
      IngestOutcome,
      | 'source_not_found'
      | 'source_needs_file'
      | 'no_articles_in_scope'
      | 'embedding_unavailable'
      | 'time_limit_exceeded'
    >
  | { ok: false; error: 'fetch_failed'; failure: FetchFailure }
  | { ok: false; error: 'parse_failed'; failure: ParseFailure };

// All or nothing: the version, its chunks and their vectors are stored in one write after every
// step succeeded and before the signal expires. An unchanged text stores no copy at all.
export async function ingestCorpusSource(
  deps: IngestDeps,
  input: { code: string },
  signal?: AbortSignal,
): Promise<IngestResult> {
  const source = await deps.corpus.findSource(input.code);
  if (!source) return err('source_not_found');
  if (source.kind === 'guide') return err('source_needs_file');
  const fetched = await deps.fetcher.fetch(source.url);
  if (!fetched.ok) return { ok: false, error: 'fetch_failed', failure: fetched.error };
  const retrievedAt = deps.now().toISOString();
  const parsed = deps.parser.parse(fetched.value);
  if (!parsed.ok) return { ok: false, error: 'parse_failed', failure: parsed.error };

  const existing = await deps.corpus.findVersionByContent(source.id, parsed.value.contentSha256);
  if (existing) return ok({ status: 'unchanged', versionId: existing.id });

  const chunks = chunkRegulation(source, parsed.value.text);
  const articleCount = new Set(
    chunks.flatMap((c) => (c.locator.kind === 'article' ? [c.locator.article] : [])),
  ).size;
  if (articleCount === 0) return err('no_articles_in_scope');

  const indexable = chunks.filter((c) => c.indexable);
  const vectors = await deps.embedder.embedDocuments(
    indexable.map((c) => ({ title: c.heading, text: embeddingTextOf(c.body) })),
    signal,
  );
  if (signal?.aborted) return err('time_limit_exceeded');
  if (!vectors.ok) return vectors;

  const rawSha256 = await sha256Hex(fetched.value.bytes);
  const version = {
    id: newId(),
    sourceId: source.id,
    sourceCode: source.code,
    contentSha256: parsed.value.contentSha256,
    rawSha256,
    rawObjectKey: rawObjectKey(source.code, rawSha256),
    retrievedAt,
    ...(parsed.value.publisherUpdatedOn
      ? { publisherUpdatedOn: parsed.value.publisherUpdatedOn }
      : {}),
    articleCount,
  };
  const vectorOf = new Map(indexable.map((c, i) => [c, vectors.value[i] ?? null]));
  const stored: StoredChunk[] = chunks.map((c) => ({
    ...c,
    id: newId(),
    versionId: version.id,
    embedding: vectorOf.get(c) ?? null,
  }));

  const { bytes } = fetched.value;
  const { status, versionId } = await saveCandidate(deps, { version, chunks: stored, bytes });
  if (status === 'unchanged') return ok({ status, versionId });
  return ok({
    status,
    versionId,
    articleCount,
    chunkCount: stored.length,
    indexableCount: indexable.length,
  });
}
