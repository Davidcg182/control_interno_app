import { createHash } from 'node:crypto';
import { err, ok } from '@app/kernel/result';
import type { CorpusSource } from '../../domain/corpus-source.ts';
import {
  type CorpusVersion,
  type CorpusVersionApproval,
  effectiveVersionAt,
} from '../../domain/corpus-version.ts';
import type { CatalogEntry, ReferenceTarget } from '../../domain/references.ts';
import { paragraphOf, type RegulationText } from '../../domain/regulation-text.ts';
import type {
  ChunkRetriever,
  CorpusRepository,
  EmbeddingModel,
  FetchFailure,
  ParseFailure,
  RawSourceStore,
  RegulationParser,
  SourceFetcher,
  StoredChunk,
} from '../ports.ts';

export const sha256Of = (bytes: Uint8Array | string): string =>
  createHash('sha256').update(bytes).digest('hex');

// Articles in insertion order (non-integer keys keep it; integer-like keys sort numerically).
export function regulationText(articles: Record<string, readonly string[]>): RegulationText {
  return {
    preamble: [],
    articles: Object.entries(articles).map(([number, paragraphs]) => ({
      number,
      title: '',
      segments: [{ quoted: false, paragraphs: paragraphs.map(paragraphOf) }],
    })),
    closing: [],
  };
}

const fakeDimensions = 64;

// Deterministic bag of words: texts sharing words are similar, so ranking is testable offline.
export function wordVector(text: string): number[] {
  const vector = new Array<number>(fakeDimensions).fill(0);
  const words = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);
  for (const word of words) {
    let hash = 2166136261;
    for (const char of word) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
    const index = hash % fakeDimensions;
    vector[index] = (vector[index] ?? 0) + 1;
  }
  const norm = Math.hypot(...vector);
  return norm === 0 ? vector : vector.map((v) => v / norm);
}

const dot = (a: readonly number[], b: readonly number[]) =>
  a.reduce((sum, v, i) => sum + v * (b[i] ?? 0), 0);

const matchesTarget = (chunk: StoredChunk, code: string, target: ReferenceTarget) =>
  chunk.locator.kind === 'article' &&
  !chunk.locator.compiledArticle &&
  target.document === code &&
  chunk.locator.article === target.article &&
  (!target.literal || chunk.locator.literal === target.literal) &&
  (!target.numeral || chunk.locator.numeral === target.numeral);

const catalogEntryOf = (
  document: string,
  locator: Extract<StoredChunk['locator'], { kind: 'article' }>,
  indexable: boolean,
): CatalogEntry => {
  const { article, literal, numeral, compiledArticle, compiledIn } = locator;
  return {
    document,
    article,
    ...(literal ? { literal } : {}),
    ...(numeral ? { numeral } : {}),
    ...(compiledArticle ? { compiledArticle } : {}),
    ...(compiledIn ? { compiledIn } : {}),
    indexable,
  };
};

// Behaves like the adapters: versions and approvals are append-only, effective versions follow
// effectiveVersionAt, the fetcher serves what the test prepares and the parser reads it as JSON.
export function createInMemoryRegulations(
  options: { allowedHosts?: readonly string[]; now?: Date } = {},
) {
  const allowedHosts = options.allowedHosts ?? ['cancilleria.gov.co'];
  const store = {
    sources: [] as CorpusSource[],
    versions: [] as CorpusVersion[],
    chunks: [] as StoredChunk[],
    approvals: [] as CorpusVersionApproval[],
    objects: new Map<string, Uint8Array>(),
    embeddingCalls: 0,
    embeddedTexts: [] as string[],
  };
  const served = new Map<string, { bytes: Uint8Array; failure?: FetchFailure }>();
  let parserFailure: ParseFailure | undefined;
  let embedderDown = false;
  const fixedNow = options.now ?? new Date('2026-12-09T15:00:00.000Z');

  const effectiveVersions = (asOf: string, documentCodes?: readonly string[]) =>
    store.sources
      .filter((s) => !documentCodes || documentCodes.includes(s.code))
      .flatMap((source) => {
        const approval = effectiveVersionAt(
          store.approvals.filter((a) => a.sourceId === source.id),
          asOf,
        );
        return approval ? [{ source, approval }] : [];
      });

  const corpus: CorpusRepository = {
    findSource: (code) => Promise.resolve(store.sources.find((s) => s.code === code) ?? null),
    listSources: () => Promise.resolve([...store.sources]),
    saveSource: (source) => {
      store.sources.push(source);
      return Promise.resolve();
    },
    findVersionByContent: (sourceId, contentSha256) =>
      Promise.resolve(
        store.versions.find((v) => v.sourceId === sourceId && v.contentSha256 === contentSha256) ??
          null,
      ),
    saveVersion: (version, chunks) => {
      store.versions.push(version);
      store.chunks.push(...chunks);
      return Promise.resolve();
    },
    findVersion: (versionId) =>
      Promise.resolve(store.versions.find((v) => v.id === versionId) ?? null),
    listApprovals: (sourceId) =>
      Promise.resolve(store.approvals.filter((a) => a.sourceId === sourceId)),
    saveApproval: (approval) => {
      store.approvals.push(approval);
      return Promise.resolve();
    },
    listCandidates: () =>
      Promise.resolve(
        store.versions
          .filter((v) => !store.approvals.some((a) => a.versionId === v.id))
          .map((v) => {
            const chunks = store.chunks.filter((c) => c.versionId === v.id);
            const source = store.sources.find((s) => s.id === v.sourceId);
            return {
              versionId: v.id,
              sourceCode: v.sourceCode,
              sourceTitle: source?.title ?? '',
              contentSha256: v.contentSha256,
              retrievedAt: v.retrievedAt,
              ...(v.publisherUpdatedOn ? { publisherUpdatedOn: v.publisherUpdatedOn } : {}),
              articleCount: v.articleCount,
              chunkCount: chunks.length,
              indexableCount: chunks.filter((c) => c.indexable).length,
            };
          }),
      ),
    catalogEntries: ({ asOf, documentCodes }) =>
      Promise.resolve(
        effectiveVersions(asOf, documentCodes).flatMap(({ source, approval }) =>
          store.chunks
            .filter((c) => c.versionId === approval.versionId)
            .flatMap((c) =>
              c.locator.kind === 'article'
                ? [catalogEntryOf(source.code, c.locator, c.indexable)]
                : [],
            ),
        ),
      ),
  };

  const retriever: ChunkRetriever = {
    searchSimilar: (vector, { asOf, k, documentCodes, targets }) =>
      Promise.resolve(
        effectiveVersions(asOf, documentCodes)
          .flatMap(({ source, approval }) =>
            store.chunks
              .filter((c) => c.versionId === approval.versionId && c.indexable && c.embedding)
              .filter((c) => !targets || targets.some((t) => matchesTarget(c, source.code, t)))
              .map((c) => ({
                chunkId: c.id,
                versionId: c.versionId,
                documentCode: source.code,
                documentTitle: source.title,
                sourceUrl: source.url,
                effectiveFrom: approval.effectiveFrom,
                heading: c.heading,
                body: c.body,
                locator: c.locator,
                similarity: dot(vector, c.embedding ?? []),
              })),
          )
          .sort((a, b) => b.similarity - a.similarity)
          .slice(0, k),
      ),
  };

  const embedder: EmbeddingModel = {
    model: 'fake-words',
    dimensions: fakeDimensions,
    embedDocuments: (inputs) => {
      store.embeddingCalls += 1;
      store.embeddedTexts.push(...inputs.map((i) => i.text));
      if (embedderDown) return Promise.resolve(err('embedding_unavailable'));
      return Promise.resolve(ok(inputs.map((i) => wordVector(i.text))));
    },
    embedQuery: (text) => {
      store.embeddingCalls += 1;
      if (embedderDown) return Promise.resolve(err('embedding_unavailable'));
      return Promise.resolve(ok(wordVector(text)));
    },
  };

  const isAllowed = (url: string) => {
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'https:' && allowedHosts.includes(parsed.hostname);
    } catch {
      return false;
    }
  };

  const fetcher: SourceFetcher = {
    isAllowed,
    fetch: (url) => {
      const page = served.get(url);
      if (!page) return Promise.resolve(err('http_status'));
      if (page.failure) return Promise.resolve(err(page.failure));
      return Promise.resolve(ok({ bytes: page.bytes, contentType: 'text/html' }));
    },
  };

  const parser: RegulationParser = {
    parse: ({ bytes }) => {
      if (parserFailure) return err(parserFailure);
      const { text } = JSON.parse(new TextDecoder().decode(bytes)) as { text: RegulationText };
      return ok({ text, contentSha256: sha256Of(JSON.stringify(text)) });
    },
  };

  const rawSources: RawSourceStore = {
    put: (key, bytes) => {
      const existing = store.objects.get(key);
      if (existing && sha256Of(existing) !== sha256Of(bytes)) {
        return Promise.reject(new Error(`Object ${key} exists with other content`));
      }
      store.objects.set(key, bytes);
      return Promise.resolve();
    },
  };

  return {
    store,
    deps: { corpus, retriever, embedder, fetcher, parser, rawSources, now: () => fixedNow },
    now: () => fixedNow,
    sha256Of,
    contentHashOf: (text: RegulationText) => sha256Of(JSON.stringify(text)),
    // The markup changes the bytes but not the text, like an ad around the norm.
    serve: (url: string, text: RegulationText, page: { markup?: string } = {}): Uint8Array => {
      const bytes = new TextEncoder().encode(JSON.stringify({ text, markup: page.markup ?? '' }));
      served.set(url, { bytes });
      parserFailure = undefined;
      return bytes;
    },
    fetchFails: (url: string, failure: FetchFailure) => {
      const page = served.get(url);
      served.set(url, { bytes: page?.bytes ?? new Uint8Array(), failure });
    },
    parserFails: (failure: ParseFailure) => {
      parserFailure = failure;
    },
    embedderFails: () => {
      embedderDown = true;
    },
  };
}

export type InMemoryRegulations = ReturnType<typeof createInMemoryRegulations>;
