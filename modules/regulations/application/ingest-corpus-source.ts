import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { type ArticlePrefixes, prefixesWithoutArticle } from '../domain/article-scope.ts';
import { chunkRegulation, embeddingTextOf } from '../domain/chunking.ts';
import { rawObjectKey } from '../domain/corpus-version.ts';
import { sha256Hex } from './content-hash.ts';
import { embedMissing } from './embed-missing.ts';
import type {
  CorpusRepository,
  EmbeddingFailure,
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
      'source_not_found' | 'source_needs_file' | EmbeddingFailure | 'time_limit_exceeded'
    >
  | { ok: false; error: 'no_articles_in_scope'; missingArticles: string[] }
  | { ok: false; error: 'fetch_failed'; failure: FetchFailure }
  | { ok: false; error: 'parse_failed'; failure: ParseFailure };

// All or nothing: the version, its chunks and their vectors are stored in one write after every
// step succeeded and before the signal expires. An unchanged text stores no copy at all. Without a
// scope, it keeps that of the last version nobody dismissed.
export async function ingestCorpusSource(
  deps: IngestDeps,
  input: { code: string; articlePrefixes?: ArticlePrefixes },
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

  const { text, contentSha256 } = parsed.value;
  const articlePrefixes =
    input.articlePrefixes ??
    (await deps.corpus.findLatestVersion(source.id))?.articlePrefixes ??
    source.articlePrefixes;
  const missingArticles = prefixesWithoutArticle(
    articlePrefixes,
    text.articles.map((a) => a.number),
  );
  if (text.articles.length === 0 || missingArticles.length > 0) {
    return { ok: false, error: 'no_articles_in_scope', missingArticles };
  }

  const existing = await deps.corpus.findVersionByContent(
    source.id,
    contentSha256,
    articlePrefixes,
  );
  if (existing) return ok({ status: 'unchanged', versionId: existing.id });

  const chunks = chunkRegulation({ ...source, articlePrefixes }, text);
  const articleCount = new Set(
    chunks.flatMap((c) => (c.locator.kind === 'article' ? [c.locator.article] : [])),
  ).size;
  const indexable = chunks.filter((c) => c.indexable);
  const vectors = await embedMissing(
    deps.embedder,
    (model) => deps.corpus.findEmbeddings(source.id, model, indexable),
    indexable,
    embeddingTextOf,
    signal,
  );
  if (signal?.aborted) return err('time_limit_exceeded');
  if (!vectors.ok) return vectors;

  const rawSha256 = await sha256Hex(fetched.value.bytes);
  const version = {
    id: newId(),
    sourceId: source.id,
    sourceCode: source.code,
    contentSha256,
    rawSha256,
    rawObjectKey: rawObjectKey(source.code, rawSha256),
    retrievedAt,
    ...(parsed.value.publisherUpdatedOn
      ? { publisherUpdatedOn: parsed.value.publisherUpdatedOn }
      : {}),
    articleCount,
    articlePrefixes,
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
