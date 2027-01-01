import { createHash } from 'node:crypto';
import { newId } from '@app/kernel/id';
import { err, ok } from '@app/kernel/result';
import { type ArticlePrefixes, sameArticlePrefixes } from '../../domain/article-scope.ts';
import type { CorpusSource } from '../../domain/corpus-source.ts';
import {
  type CorpusVersion,
  type CorpusVersionApproval,
  type CorpusVersionDismissal,
  latestApproval,
} from '../../domain/corpus-version.ts';
import {
  annulmentOf,
  checkDocumentAnnulment,
  checkDocumentRegistration,
  type DocumentHistory,
  type EntityDocumentAnnulment,
  type EntityDocumentRetirement,
  liveHistory,
} from '../../domain/document-history.ts';
import type { LayoutLine } from '../../domain/document-layout.ts';
import type { EntityDocument, EntityDocumentVersion } from '../../domain/entity-document.ts';
import type {
  ArticleCatalogEntry,
  ArticleTarget,
  CatalogEntry,
  ReferenceTarget,
} from '../../domain/references.ts';
import { paragraphOf, type RegulationText } from '../../domain/regulation-text.ts';
import type { RegulationIngestion } from '../../domain/regulation-ingestion.ts';
import type { RegulationRequest } from '../../domain/regulation-request.ts';
import { checkRetirement, effectiveAt, type Retirement } from '../../domain/retirement.ts';
import type {
  ChunkFilters,
  ChunkRetriever,
  CorpusRepository,
  DocumentLayoutReader,
  DocumentReadFailure,
  EmbeddingFailure,
  EmbeddingModel,
  EntityDocumentRepository,
  FetchFailure,
  IngestionJob,
  IngestionLauncher,
  ParseFailure,
  RawSourceStore,
  RegulationIngestionRepository,
  RegulationParser,
  RegulationRequestRepository,
  RegulationsAccessPolicy,
  RegulationsActivity,
  RegulationsActivityLog,
  RegulationsEntityNames,
  RetrievedChunk,
  SourceFetcher,
  StoredChunk,
  StoredDocumentChunk,
} from '../ports.ts';
import { testOperator } from './operator-fixture.ts';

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
    dismissals: [] as CorpusVersionDismissal[],
    ingestions: [] as RegulationIngestion[],
    requests: [] as RegulationRequest[],
    activityEntries: [] as RegulationsActivity[],
    retirements: [] as Retirement[],
    entityDocuments: [] as EntityDocument[],
    entityVersions: [] as EntityDocumentVersion[],
    entityChunks: [] as StoredDocumentChunk[],
    entityRetirements: [] as EntityDocumentRetirement[],
    entityAnnulments: [] as EntityDocumentAnnulment[],
    objects: new Map<string, Uint8Array>(),
    launched: [] as IngestionJob[],
    embeddingCalls: 0,
    embeddedTexts: [] as string[],
  };
  const served = new Map<string, { bytes: Uint8Array; failure?: FetchFailure }>();
  let parserFailure: ParseFailure | undefined;
  let readerFailure: DocumentReadFailure | undefined;
  let embedderDown: EmbeddingFailure | undefined;
  let activityLogDown = false;
  let whileEmbedding: (signal?: AbortSignal) => Promise<void> = () => Promise.resolve();
  const users: { entityId: string; userId: string }[] = [testOperator];
  let currentTime = options.now ?? new Date('2026-12-09T15:00:00.000Z');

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

  const historyOf = (document: EntityDocument): DocumentHistory => ({
    document,
    versions: store.entityVersions
      .filter((v) => v.documentId === document.id)
      .map((v) => ({
        ...v,
        sectionCount: store.entityChunks.filter((c) => c.versionId === v.id && c.indexable).length,
      })),
    retirements: store.entityRetirements.filter((r) => r.sourceId === document.id),
    annulments: store.entityAnnulments.filter((a) => a.documentId === document.id),
  });
  const findHistory = (entityId: string, code: string) => {
    const document = store.entityDocuments.find((d) => d.entityId === entityId && d.code === code);
    return document ? historyOf(document) : null;
  };

  const documentStateOf = (document: EntityDocument, asOf: string) => {
    const { versions, retirements } = liveHistory(historyOf(document));
    return effectiveAt(versions, retirements, asOf);
  };

  const effectiveDocuments = (entityId: string, asOf: string, documentCodes?: readonly string[]) =>
    store.entityDocuments
      .filter((d) => d.entityId === entityId && (!documentCodes || documentCodes.includes(d.code)))
      .flatMap((document) => {
        const state = documentStateOf(document, asOf);
        return state.status === 'effective' ? [{ document, version: state.value }] : [];
      });

  const isLive = (version: CorpusVersion) =>
    !store.dismissals.some((d) => d.versionId === version.id);
  const approvalsOf = (sourceId: string) => store.approvals.filter((a) => a.sourceId === sourceId);
  const retirementsOf = (sourceId: string) =>
    store.retirements.filter((r) => r.sourceId === sourceId);
  const versionByContent = (
    sourceId: string,
    contentSha256: string,
    articlePrefixes: ArticlePrefixes,
  ) =>
    store.versions.find(
      (v) =>
        v.sourceId === sourceId &&
        v.contentSha256 === contentSha256 &&
        sameArticlePrefixes(v.articlePrefixes, articlePrefixes) &&
        isLive(v) &&
        (!store.approvals.some((a) => a.versionId === v.id) ||
          latestApproval(approvalsOf(sourceId))?.versionId === v.id),
    ) ?? null;
  // Stores the event only if it is still allowed, like the adapters under their lock.
  const saveIf = <T>(allowed: boolean, events: T[], event: T): Promise<boolean> => {
    if (allowed) events.push(event);
    return Promise.resolve(allowed);
  };

  const corpus: CorpusRepository = {
    findSource: (code) => Promise.resolve(store.sources.find((s) => s.code === code) ?? null),
    listSources: () => Promise.resolve([...store.sources]),
    saveSource: (source) =>
      saveIf(!store.sources.some((s) => s.code === source.code), store.sources, source),
    findVersionByContent: (sourceId, contentSha256, articlePrefixes) =>
      Promise.resolve(versionByContent(sourceId, contentSha256, articlePrefixes)),
    // One model only: what tells models apart is tested against the adapter.
    findEmbeddings: (sourceId, _model, texts) =>
      Promise.resolve(
        texts.map(({ heading, body }) => {
          const stored = store.chunks.find(
            (c) =>
              c.heading === heading &&
              c.body === body &&
              c.embedding &&
              store.versions.some((v) => v.id === c.versionId && v.sourceId === sourceId),
          );
          return stored?.embedding ?? null;
        }),
      ),
    saveVersion: (version, chunks) => {
      const { sourceId, contentSha256, articlePrefixes } = version;
      const same = versionByContent(sourceId, contentSha256, articlePrefixes) !== null;
      if (!same) store.chunks.push(...chunks);
      return saveIf(!same, store.versions, version);
    },
    findVersion: (versionId) =>
      Promise.resolve(store.versions.find((v) => v.id === versionId) ?? null),
    findLatestVersion: (sourceId) =>
      Promise.resolve(
        store.versions.filter((v) => v.sourceId === sourceId && isLive(v)).at(-1) ?? null,
      ),
    listChunks: (versionId) =>
      Promise.resolve(store.chunks.filter((c) => c.versionId === versionId)),
    listApprovals: (sourceId) => Promise.resolve(approvalsOf(sourceId)),
    saveApproval: (approval) => {
      const { sourceId, versionId, effectiveFrom } = approval;
      const allowed =
        !store.dismissals.some((d) => d.versionId === versionId) &&
        !approvalsOf(sourceId).some(
          (a) => a.versionId === versionId || a.effectiveFrom >= effectiveFrom,
        ) &&
        !retirementsOf(sourceId).some((r) => r.retiredFrom >= effectiveFrom);
      return saveIf(allowed, store.approvals, approval);
    },
    saveReactivation: (approval) => {
      const { sourceId, versionId, effectiveFrom } = approval;
      const last = latestApproval(approvalsOf(sourceId));
      const retirements = retirementsOf(sourceId);
      const allowed =
        last?.versionId === versionId &&
        retirements.some((r) => r.retiredFrom > last.effectiveFrom) &&
        !retirements.some((r) => r.retiredFrom >= effectiveFrom);
      return saveIf(allowed, store.approvals, approval);
    },
    findDismissal: (versionId) =>
      Promise.resolve(store.dismissals.find((d) => d.versionId === versionId) ?? null),
    saveDismissal: (dismissal) => {
      const decided = [...store.approvals, ...store.dismissals].some(
        (d) => d.versionId === dismissal.versionId,
      );
      return saveIf(!decided, store.dismissals, dismissal);
    },
    listCandidates: () =>
      Promise.resolve(
        store.versions
          .filter((v) => isLive(v) && !store.approvals.some((a) => a.versionId === v.id))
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
    listRetirements: (sourceId) => Promise.resolve(retirementsOf(sourceId)),
    saveRetirement: (retirement) => {
      const lastApproval = approvalsOf(retirement.sourceId).reduce(
        (max, a) => (a.effectiveFrom > max ? a.effectiveFrom : max),
        '',
      );
      const allowed =
        lastApproval !== '' &&
        retirement.retiredFrom > lastApproval &&
        !retirementsOf(retirement.sourceId).some((r) => r.retiredFrom > lastApproval);
      return saveIf(allowed, store.retirements, retirement);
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
      Promise.resolve(
        effectiveVersions(asOf).flatMap(({ source, approval }) => {
          const version = store.versions.find((v) => v.id === approval.versionId);
          if (!version) return [];
          const { articlePrefixes, officialVersion } = version;
          const { effectiveFrom } = approval;
          return [
            {
              ...source,
              articlePrefixes,
              versionId: version.id,
              effectiveFrom,
              ...(officialVersion ? { officialVersion } : {}),
            },
          ];
        }),
      ),
    catalogEntries: ({ asOf }) =>
      Promise.resolve(
        effectiveVersions(asOf).flatMap(({ source, approval }) =>
          store.chunks
            .filter((c) => c.versionId === approval.versionId)
            .flatMap((c) => catalogEntryOf(source.code, c)),
        ),
      ),
  };

  const ingestions: RegulationIngestionRepository = {
    start: (ingestion) => {
      const busy = store.ingestions.some(
        (i) => i.sourceId === ingestion.sourceId && i.status === 'running',
      );
      return saveIf(!busy, store.ingestions, ingestion);
    },
    find: (entityId, ingestionId) =>
      Promise.resolve(
        store.ingestions.find((i) => i.entityId === entityId && i.id === ingestionId) ?? null,
      ),
    finish: (entityId, ingestionId, result) => {
      store.ingestions = store.ingestions.map((i) =>
        i.entityId === entityId && i.id === ingestionId && i.status === 'running'
          ? { ...i, ...result }
          : i,
      );
      return Promise.resolve();
    },
    latestBySource: (entityId) => {
      const latest = new Map<string, RegulationIngestion>();
      for (const ingestion of store.ingestions) {
        if (ingestion.entityId === entityId) latest.set(ingestion.sourceId, ingestion);
      }
      return Promise.resolve([...latest.values()]);
    },
  };

  const requests: RegulationRequestRepository = {
    save: (request) =>
      saveIf(!store.requests.some((r) => r.id === request.id), store.requests, request),
    find: (entityId, requestId) =>
      Promise.resolve(
        store.requests.find((r) => r.entityId === entityId && r.id === requestId) ?? null,
      ),
    list: (entityId) =>
      Promise.resolve(store.requests.filter((r) => r.entityId === entityId).reverse()),
    close: (entityId, requestId, closure) => {
      const index = store.requests.findIndex(
        (r) => r.entityId === entityId && r.id === requestId && r.status === 'pending',
      );
      const pending = store.requests[index];
      if (pending) store.requests[index] = { ...pending, ...closure };
      return Promise.resolve(pending !== undefined);
    },
    closePending: (entityId, closure) => {
      store.requests = store.requests.map((r) =>
        r.entityId === entityId && r.status === 'pending' ? { ...r, ...closure } : r,
      );
      return Promise.resolve();
    },
    listPending: () => Promise.resolve(store.requests.filter((r) => r.status === 'pending')),
  };

  const launcher: IngestionLauncher = {
    launch: (job) => {
      store.launched.push(job);
      return Promise.resolve();
    },
  };

  const activityLog: RegulationsActivityLog = {
    record: (entry) => {
      if (activityLogDown) {
        activityLogDown = false;
        return Promise.reject(new Error('activity log down'));
      }
      if (!users.some((u) => u.entityId === entry.entityId && u.userId === entry.recordedBy)) {
        return Promise.reject(new Error('recorded_by is not a user of the entity'));
      }
      if (!store.activityEntries.some((e) => e.id === entry.id)) store.activityEntries.push(entry);
      return Promise.resolve();
    },
  };

  const entities: { entityId: string; name: string }[] = [];
  const entityNames: RegulationsEntityNames = {
    namesOf: (ids) => Promise.resolve(entities.filter((e) => ids.includes(e.entityId))),
  };

  const policy: RegulationsAccessPolicy = {
    can: (actor, capability) => actor.capabilities.includes(capability),
  };

  const documents: EntityDocumentRepository = {
    findHistory: (entityId, code) => Promise.resolve(findHistory(entityId, code)),
    list: (entityId) =>
      Promise.resolve(store.entityDocuments.filter((d) => d.entityId === entityId).map(historyOf)),
    listCodes: (entityId) =>
      Promise.resolve(
        store.entityDocuments.filter((d) => d.entityId === entityId).map((d) => d.code),
      ),
    findEmbeddings: (entityId, _model, texts) =>
      Promise.resolve(
        texts.map(({ heading, body }) => {
          const stored = store.entityChunks.find(
            (c) =>
              c.heading === heading &&
              c.body === body &&
              c.embedding &&
              store.entityVersions.some((v) => v.id === c.versionId && v.entityId === entityId),
          );
          return stored?.embedding ?? null;
        }),
      ),
    saveVersion: (document, version, chunks) => {
      const history = findHistory(document.entityId, document.code);
      const checked = checkDocumentRegistration(history, version);
      const allowed =
        (!history || history.document.id === document.id) &&
        checked.ok &&
        checked.value.status === 'new';
      if (allowed && !history) store.entityDocuments.push(document);
      if (allowed) store.entityChunks.push(...chunks);
      return saveIf(allowed, store.entityVersions, version);
    },
    saveRetirement: (document, retirement) => {
      const { versions, retirements } = liveHistory(historyOf(document));
      const checked = checkRetirement(versions, retirements, retirement);
      const allowed = checked.ok && checked.value.status === 'new';
      return saveIf(allowed, store.entityRetirements, retirement);
    },
    saveAnnulment: (document, annulment) => {
      const history = historyOf(document);
      const checked = checkDocumentAnnulment(history, annulment);
      const allowed = checked.ok && !annulmentOf(history, annulment.event);
      return saveIf(allowed, store.entityAnnulments, annulment);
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

  const marksOf = ({ locator }: StoredChunk) =>
    locator.kind === 'article'
      ? [locator.literal, locator.numeral].filter((mark) => mark !== undefined).length
      : 0;
  const leadInOf = (item: StoredChunk): string | undefined => {
    const above = store.chunks
      .filter(
        (c) =>
          c.versionId === item.versionId &&
          c.ordinal < item.ordinal &&
          c.locator.kind === 'article' &&
          item.locator.kind === 'article' &&
          c.locator.article === item.locator.article &&
          c.locator.compiledArticle === item.locator.compiledArticle &&
          marksOf(c) < marksOf(item),
      )
      .sort((a, b) => b.ordinal - a.ordinal)[0]?.body;
    return above && /:\s*$|^art[íi]culo\s/i.test(above) ? above : undefined;
  };

  const nationalChunks = (vector: readonly number[], filters: ChunkFilters): RetrievedChunk[] =>
    effectiveVersions(filters.asOf, filters.documentCodes).flatMap(({ source, approval }) => {
      const version = store.versions.find((v) => v.id === approval.versionId);
      return store.chunks
        .filter((c) => c.versionId === approval.versionId && c.indexable && c.embedding)
        .filter(
          (c) => !filters.targets || filters.targets.some((t) => matchesTarget(c, source.code, t)),
        )
        .map((c) => ({ ...c, leadIn: leadInOf(c) }))
        .map(({ leadIn, ...c }) => ({
          chunkId: c.id,
          versionId: c.versionId,
          documentCode: source.code,
          documentTitle: source.title,
          sourceUrl: source.url,
          ...(version?.officialVersion ? { officialVersion: version.officialVersion } : {}),
          ...(version?.sourceFile ? { sourceFile: version.sourceFile } : {}),
          effectiveFrom: approval.effectiveFrom,
          heading: c.heading,
          ...(leadIn ? { leadIn } : {}),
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
      const { lines, pageCount } = JSON.parse(
        new TextDecoder().decode(bytes).replace(/^%PDF-/, ''),
      ) as {
        lines: LayoutLine[];
        pageCount: number;
      };
      return Promise.resolve(ok({ lines, pageCount, rawSha256: sha256Of(bytes) }));
    },
  };

  const embedder: EmbeddingModel = {
    model: 'fake-words',
    dimensions: fakeDimensions,
    embedDocuments: async (inputs, signal) => {
      store.embeddingCalls += 1;
      store.embeddedTexts.push(...inputs.map((i) => i.text));
      await whileEmbedding(signal);
      if (embedderDown) return err(embedderDown);
      return ok(inputs.map((i) => wordVector(i.text)));
    },
    embedQuery: (text) => {
      store.embeddingCalls += 1;
      if (embedderDown) return Promise.resolve(err(embedderDown));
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
    get: (key) => Promise.resolve(store.objects.get(key) ?? null),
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
      ingestions,
      requests,
      launcher,
      activityLog,
      entityNames,
      policy,
      now: () => currentTime,
    },
    now: () => currentTime,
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
    passMinutes: (minutes: number) => {
      currentTime = new Date(currentTime.getTime() + minutes * 60_000);
    },
    plantUser: (entityId: string) => {
      const user = { entityId, userId: newId() };
      users.push(user);
      return user;
    },
    plantEntity: (name: string) => {
      const entityId = newId();
      entities.push({ entityId, name });
      return entityId;
    },
    // Only the next entry fails, so a retry can complete what it left out.
    activityLogFails: () => {
      activityLogDown = true;
    },
    activityOf: (action: RegulationsActivity['action']) =>
      store.activityEntries.filter((e) => e.action === action),
    embedderFails: (failure: EmbeddingFailure = 'embedding_unavailable') => {
      embedderDown = failure;
    },
    // The long step of an ingestion: what happens while the model answers.
    duringEmbedding: (step: typeof whileEmbedding) => {
      whileEmbedding = step;
    },
  };
}

export type InMemoryRegulations = ReturnType<typeof createInMemoryRegulations>;
