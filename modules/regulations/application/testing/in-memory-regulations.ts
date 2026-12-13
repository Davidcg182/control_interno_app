import { createHash } from 'node:crypto';
import { err, ok } from '@app/kernel/result';
import type { CorpusSource } from '../../domain/corpus-source.ts';
import type { CorpusVersion, CorpusVersionApproval } from '../../domain/corpus-version.ts';
import type { LayoutLine } from '../../domain/document-layout.ts';
import type { EntityDocument, EntityDocumentVersion } from '../../domain/entity-document.ts';
import type {
  ArticleCatalogEntry,
  ArticleTarget,
  CatalogEntry,
  ReferenceTarget,
} from '../../domain/references.ts';
import { paragraphOf, type RegulationText } from '../../domain/regulation-text.ts';
import { effectiveAt, type Retirement } from '../../domain/retirement.ts';
import type {
  ChunkFilters,
  ChunkRetriever,
  CorpusRepository,
  DocumentLayoutReader,
  DocumentReadFailure,
  EmbeddingModel,
  EntityDocumentRepository,
  EntityDocumentRetirement,
  FetchFailure,
  ParseFailure,
  RawSourceStore,
  RegulationParser,
  RetrievedChunk,
  SourceFetcher,
  StoredChunk,
  StoredDocumentChunk,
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

const isArticleTarget = (target: ReferenceTarget): target is ArticleTarget => 'article' in target;

const matchesTarget = (chunk: StoredChunk, code: string, target: ReferenceTarget) =>
  target.document === code &&
  (isArticleTarget(target)
    ? matchesArticle(chunk, target)
    : chunk.locator.kind === 'document_section' && chunk.locator.path === target.section);

const matchesArticle = (chunk: StoredChunk, target: ArticleTarget) =>
  chunk.locator.kind === 'article' &&
  !chunk.locator.compiledArticle &&
  chunk.locator.article === target.article &&
  (!target.literal || chunk.locator.literal === target.literal) &&
  (!target.numeral || chunk.locator.numeral === target.numeral);

const catalogEntryOf = (document: string, chunk: StoredChunk): CatalogEntry[] => {
  const { locator, indexable } = chunk;
  if (locator.kind === 'document_section') {
    return [{ document, section: locator.path, indexable, national: true }];
  }
  return locator.kind === 'article' ? [articleEntryOf(document, locator, indexable)] : [];
};

const articleEntryOf = (
  document: string,
  locator: Extract<StoredChunk['locator'], { kind: 'article' }>,
  indexable: boolean,
): ArticleCatalogEntry => {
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

// Behaves like the adapters: everything is append-only, effective versions follow effectiveAt,
// entity documents are only seen within their entity, the fetcher serves what the test prepares
// and the parser and the layout reader read it as JSON.
export function createInMemoryRegulations(
  options: { allowedHosts?: readonly string[]; now?: Date } = {},
) {
  const allowedHosts = options.allowedHosts ?? ['cancilleria.gov.co', 'www.funcionpublica.gov.co'];
  const store = {
    sources: [] as CorpusSource[],
    versions: [] as CorpusVersion[],
    chunks: [] as StoredChunk[],
    approvals: [] as CorpusVersionApproval[],
    retirements: [] as Retirement[],
    entityDocuments: [] as EntityDocument[],
    entityVersions: [] as EntityDocumentVersion[],
    entityChunks: [] as StoredDocumentChunk[],
    entityRetirements: [] as EntityDocumentRetirement[],
    objects: new Map<string, Uint8Array>(),
    embeddingCalls: 0,
    embeddedTexts: [] as string[],
  };
  const served = new Map<string, { bytes: Uint8Array; failure?: FetchFailure }>();
  let parserFailure: ParseFailure | undefined;
  let readerFailure: DocumentReadFailure | undefined;
  let embedderDown = false;
  const fixedNow = options.now ?? new Date('2026-12-09T15:00:00.000Z');

  const stateOf = (source: CorpusSource, asOf: string) =>
    effectiveAt(
      store.approvals.filter((a) => a.sourceId === source.id),
      store.retirements.filter((r) => r.sourceId === source.id),
      asOf,
    );

  const effectiveVersions = (asOf: string, documentCodes?: readonly string[]) =>
    store.sources
      .filter((s) => !documentCodes || documentCodes.includes(s.code))
      .flatMap((source) => {
        const state = stateOf(source, asOf);
        return state.status === 'effective' ? [{ source, approval: state.value }] : [];
      });

  const documentStateOf = (document: EntityDocument, asOf: string) =>
    effectiveAt(
      store.entityVersions.filter((v) => v.documentId === document.id),
      store.entityRetirements.filter((r) => r.sourceId === document.id),
      asOf,
    );

  const effectiveDocuments = (entityId: string, asOf: string, documentCodes?: readonly string[]) =>
    store.entityDocuments
      .filter((d) => d.entityId === entityId && (!documentCodes || documentCodes.includes(d.code)))
      .flatMap((document) => {
        const state = documentStateOf(document, asOf);
        return state.status === 'effective' ? [{ document, version: state.value }] : [];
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
    findLatestVersion: (sourceId) =>
      Promise.resolve(store.versions.filter((v) => v.sourceId === sourceId).at(-1) ?? null),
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
              ...(v.officialVersion ? { officialVersion: v.officialVersion } : {}),
              ...(v.sourceFile ? { sourceFile: v.sourceFile } : {}),
              ...(v.pageCount ? { pageCount: v.pageCount } : {}),
              articleCount: v.articleCount,
              chunkCount: chunks.length,
              indexableCount: chunks.filter((c) => c.indexable).length,
            };
          }),
      ),
    listRetirements: (sourceId) =>
      Promise.resolve(store.retirements.filter((r) => r.sourceId === sourceId)),
    saveRetirement: (retirement) => {
      store.retirements.push(retirement);
      return Promise.resolve();
    },
    retiredAt: ({ asOf }) =>
      Promise.resolve(
        store.sources.flatMap((source) => {
          const state = stateOf(source, asOf);
          return state.status === 'retired'
            ? [{ document: source.code, retiredFrom: state.retiredFrom }]
            : [];
        }),
      ),
    listEffectiveSources: ({ asOf }) =>
      Promise.resolve(effectiveVersions(asOf).map(({ source }) => source)),
    catalogEntries: ({ asOf }) =>
      Promise.resolve(
        effectiveVersions(asOf).flatMap(({ source, approval }) =>
          store.chunks
            .filter((c) => c.versionId === approval.versionId)
            .flatMap((c) => catalogEntryOf(source.code, c)),
        ),
      ),
  };

  const documents: EntityDocumentRepository = {
    findDocument: (entityId, code) =>
      Promise.resolve(
        store.entityDocuments.find((d) => d.entityId === entityId && d.code === code) ?? null,
      ),
    listCodes: (entityId) =>
      Promise.resolve(
        store.entityDocuments.filter((d) => d.entityId === entityId).map((d) => d.code),
      ),
    listVersions: (entityId, documentId) =>
      Promise.resolve(
        store.entityVersions.filter((v) => v.entityId === entityId && v.documentId === documentId),
      ),
    listRetirements: (entityId, documentId) =>
      Promise.resolve(
        store.entityRetirements.filter((r) => r.entityId === entityId && r.sourceId === documentId),
      ),
    findVersionByContent: (entityId, documentId, contentSha256) =>
      Promise.resolve(
        store.entityVersions.find(
          (v) =>
            v.entityId === entityId &&
            v.documentId === documentId &&
            v.contentSha256 === contentSha256,
        ) ?? null,
      ),
    saveVersion: (document, version, chunks) => {
      if (!store.entityDocuments.some((d) => d.id === document.id))
        store.entityDocuments.push(document);
      store.entityVersions.push(version);
      store.entityChunks.push(...chunks);
      return Promise.resolve();
    },
    saveRetirement: (retirement) => {
      store.entityRetirements.push(retirement);
      return Promise.resolve();
    },
    catalogEntries: ({ entityId, asOf }) =>
      Promise.resolve(
        effectiveDocuments(entityId, asOf).flatMap(({ document, version }) =>
          store.entityChunks
            .filter((c) => c.versionId === version.id)
            .map((c) => ({
              document: document.code,
              section: c.locator.path,
              indexable: c.indexable,
            })),
        ),
      ),
    retiredAt: ({ entityId, asOf }) =>
      Promise.resolve(
        store.entityDocuments
          .filter((d) => d.entityId === entityId)
          .flatMap((document) => {
            const state = documentStateOf(document, asOf);
            return state.status === 'retired'
              ? [{ document: document.code, retiredFrom: state.retiredFrom }]
              : [];
          }),
      ),
  };

  const nationalChunks = (vector: readonly number[], filters: ChunkFilters): RetrievedChunk[] =>
    effectiveVersions(filters.asOf, filters.documentCodes).flatMap(({ source, approval }) => {
      const version = store.versions.find((v) => v.id === approval.versionId);
      return store.chunks
        .filter((c) => c.versionId === approval.versionId && c.indexable && c.embedding)
        .filter(
          (c) => !filters.targets || filters.targets.some((t) => matchesTarget(c, source.code, t)),
        )
        .map((c) => ({
          chunkId: c.id,
          versionId: c.versionId,
          documentCode: source.code,
          documentTitle: source.title,
          sourceUrl: source.url,
          ...(version?.officialVersion ? { officialVersion: version.officialVersion } : {}),
          ...(version?.sourceFile ? { sourceFile: version.sourceFile } : {}),
          effectiveFrom: approval.effectiveFrom,
          heading: c.heading,
          body: c.body,
          locator: c.locator,
          similarity: dot(vector, c.embedding ?? []),
        }));
    });

  const entityChunks = (vector: readonly number[], filters: ChunkFilters): RetrievedChunk[] => {
    const { entity, targets, asOf } = filters;
    if (!entity) return [];
    return effectiveDocuments(entity.entityId, asOf, entity.documentCodes).flatMap(
      ({ document, version }) =>
        store.entityChunks
          .filter((c) => c.versionId === version.id && c.indexable && c.embedding)
          .filter(
            (c) =>
              !targets ||
              targets.some(
                (t) =>
                  'section' in t && t.document === document.code && t.section === c.locator.path,
              ),
          )
          .map((c) => ({
            chunkId: c.id,
            versionId: c.versionId,
            documentCode: document.code,
            documentTitle: document.title,
            officialVersion: version.officialVersion,
            sourceFile: version.sourceFile,
            effectiveFrom: version.effectiveFrom,
            heading: c.heading,
            body: c.body,
            locator: c.locator,
            similarity: dot(vector, c.embedding ?? []),
          })),
    );
  };

  const retriever: ChunkRetriever = {
    searchSimilar: (vector, filters) =>
      Promise.resolve(
        [...nationalChunks(vector, filters), ...entityChunks(vector, filters)]
          .sort((a, b) => b.similarity - a.similarity)
          .slice(0, filters.k),
      ),
  };

  const reader: DocumentLayoutReader = {
    read: (bytes) => {
      if (readerFailure) return Promise.resolve(err(readerFailure));
      const { lines, pageCount } = JSON.parse(new TextDecoder().decode(bytes)) as {
        lines: LayoutLine[];
        pageCount: number;
      };
      return Promise.resolve(ok({ lines, pageCount, rawSha256: sha256Of(bytes) }));
    },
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
    deps: {
      corpus,
      documents,
      reader,
      retriever,
      embedder,
      fetcher,
      parser,
      rawSources,
      now: () => fixedNow,
    },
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
    readerFails: (failure: DocumentReadFailure) => {
      readerFailure = failure;
    },
    embedderFails: () => {
      embedderDown = true;
    },
  };
}

export type InMemoryRegulations = ReturnType<typeof createInMemoryRegulations>;
