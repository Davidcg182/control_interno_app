import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { chunkRegulation, embeddingTextOf } from '../domain/chunking.ts';
import { rawObjectKey } from '../domain/corpus-version.ts';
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
  | Result<IngestOutcome, 'source_not_found' | 'no_articles_in_scope' | 'embedding_unavailable'>
  | { ok: false; error: 'fetch_failed'; failure: FetchFailure }
  | { ok: false; error: 'parse_failed'; failure: ParseFailure };

const hex = (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');

// All or nothing: the version, its chunks and their vectors are stored in one write after every
// step succeeded. The raw copy goes right before it: a failure between them leaves only a
// write-once orphan object, and an unchanged text stores no copy at all.
export async function ingestCorpusSource(
  deps: IngestDeps,
  input: { code: string },
): Promise<IngestResult> {
  const source = await deps.corpus.findSource(input.code);
  if (!source) return err('source_not_found');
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
  );
  if (!vectors.ok) return vectors;

  const rawSha256 = hex(await crypto.subtle.digest('SHA-256', new Uint8Array(fetched.value.bytes)));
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

  await deps.rawSources.put(version.rawObjectKey, fetched.value.bytes);
  await deps.corpus.saveVersion(version, stored, deps.embedder.model);
  return ok({
    status: 'created',
    versionId: version.id,
    articleCount,
    chunkCount: stored.length,
    indexableCount: indexable.length,
  });
}
