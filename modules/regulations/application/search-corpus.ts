import { isUuid } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { isCalendarDate } from '../domain/calendar-date.ts';
import { type CorpusCitation, formatCitation } from '../domain/citation.ts';
import { corpusSourceCode } from '../domain/corpus-source.ts';
import { decideSource, type NoSourceReason } from '../domain/no-source.ts';
import {
  buildReferenceCatalog,
  parseReferences,
  resolveReference,
  type Resolution,
} from '../domain/references.ts';
import type {
  ChunkFilters,
  ChunkRetriever,
  CorpusRepository,
  EmbeddingModel,
  EntityDocumentRepository,
  RetrievedChunk,
  EmbeddingFailure,
} from './ports.ts';
import type { CorpusRetrievalProfile } from './retrieval-profile.ts';

export interface SearchCorpusInput {
  query: string;
  asOf: string;
  // The national norms to search; an empty list (an audit that chose none) is "no source".
  documentCodes?: readonly string[];
  // The entity whose documents always take part, next to the national norms.
  scope?: { entityId: string };
  k?: number;
}
export interface CorpusSearchHit {
  rank: number;
  chunkId: string;
  viaReference: boolean;
  similarity: number;
  heading: string;
  citation: CorpusCitation & { text: string };
}

export type CorpusSearchResult =
  | { outcome: 'source'; results: CorpusSearchHit[]; profileId: string; asOf: string }
  | { outcome: 'no_source'; reason: NoSourceReason; profileId: string; asOf: string };

export type SearchCorpusError =
  | 'invalid_query'
  | 'invalid_k'
  | 'invalid_as_of'
  | 'invalid_document_code'
  | 'invalid_entity'
  | EmbeddingFailure;

const maxQueryLength = 1000;
const maxK = 10;

function hitOf(chunk: RetrievedChunk, viaReference: boolean, rank: number): CorpusSearchHit {
  const citation = {
    documentCode: chunk.documentCode,
    documentTitle: chunk.documentTitle,
    versionId: chunk.versionId,
    effectiveFrom: chunk.effectiveFrom,
    ...(chunk.officialVersion ? { officialVersion: chunk.officialVersion } : {}),
    ...(chunk.sourceUrl ? { sourceUrl: chunk.sourceUrl } : {}),
    ...(chunk.sourceFile ? { sourceFile: chunk.sourceFile } : {}),
    locator: chunk.locator,
    quote: chunk.body,
  };
  return {
    rank,
    chunkId: chunk.chunkId,
    viaReference,
    similarity: chunk.similarity,
    heading: chunk.heading,
    citation: { ...citation, text: formatCitation(citation) },
  };
}

// Narrows the search to the one document a reference names, national or of the entity.
function narrowedTo(
  document: string,
  entityCodes: readonly string[],
  base: ChunkFilters,
): ChunkFilters {
  const { entity, ...national } = base;
  if (!entity || !entityCodes.includes(document)) return { ...national, documentCodes: [document] };
  return { ...national, documentCodes: [], entity: { ...entity, documentCodes: [document] } };
}

// Reference reader + vector search over the versions effective on asOf (S0-03, vector-ref). A
// reference to something the corpus lacks, to a norm the audit did not choose or to a retired
// source is settled before calling the model; a model that does not answer is an error, never
// "no source" nor a partial answer.
export async function searchCorpus(
  deps: {
    corpus: CorpusRepository;
    documents: EntityDocumentRepository;
    retriever: ChunkRetriever;
    embedder: EmbeddingModel;
    profile: CorpusRetrievalProfile;
  },
  input: SearchCorpusInput,
): Promise<Result<CorpusSearchResult, SearchCorpusError>> {
  const query = input.query.trim();
  if (query.length < 1 || query.length > maxQueryLength) return err('invalid_query');
  const k = input.k ?? deps.profile.k;
  if (!Number.isInteger(k) || k < 1 || k > maxK) return err('invalid_k');
  const { asOf, documentCodes, scope } = input;
  if (!isCalendarDate(asOf)) return err('invalid_as_of');
  if (documentCodes?.some((code) => !corpusSourceCode.test(code))) {
    return err('invalid_document_code');
  }
  if (scope && !isUuid(scope.entityId)) return err('invalid_entity');
  const answer = { profileId: deps.profile.id, asOf };
  if (documentCodes?.length === 0) {
    return ok({ outcome: 'no_source', reason: { code: 'none_selected' }, ...answer });
  }
  const filters: ChunkFilters = {
    asOf,
    k,
    ...(documentCodes ? { documentCodes } : {}),
    ...(scope ? { entity: { entityId: scope.entityId } } : {}),
  };

  const entityCodes = scope ? await deps.documents.listCodes(scope.entityId) : [];
  const reference = parseReferences(query, entityCodes)[0];
  let resolution: Resolution | undefined;
  if (reference) {
    const entityFilters = scope ? { entityId: scope.entityId, asOf } : undefined;
    const catalog = buildReferenceCatalog([
      ...(await deps.corpus.catalogEntries({ asOf })),
      ...(entityFilters ? await deps.documents.catalogEntries(entityFilters) : []),
    ]);
    const retired = [
      ...(await deps.corpus.retiredAt({ asOf })),
      ...(entityFilters ? await deps.documents.retiredAt(entityFilters) : []),
    ];
    resolution = resolveReference(reference, catalog, {
      ...(documentCodes ? { selection: documentCodes } : {}),
      retired: new Map(retired.map((r) => [r.document, r.retiredFrom])),
    });
    if (resolution.status === 'missing') {
      return ok({ outcome: 'no_source', reason: resolution.reason, ...answer });
    }
  }

  const vector = await deps.embedder.embedQuery(query);
  if (!vector.ok) return vector;
  const targets = resolution?.status === 'found' ? resolution.targets : [];
  const pinned =
    targets.length > 0
      ? await deps.retriever.searchSimilar(vector.value, { ...filters, targets })
      : [];
  const named = resolution?.status === 'found' ? resolution.documents?.[0] : undefined;
  const similar = await deps.retriever.searchSimilar(
    vector.value,
    named ? narrowedTo(named, entityCodes, filters) : filters,
  );

  const decision = decideSource(
    pinned.length > 0 ? resolution : undefined,
    similar[0]?.similarity ?? null,
    deps.profile.minSimilarity,
  );
  if (decision.kind === 'no_source')
    return ok({ outcome: 'no_source', reason: decision.reason, ...answer });

  const pinnedIds = new Set(pinned.map((c) => c.chunkId));
  const results = [...pinned, ...similar.filter((c) => !pinnedIds.has(c.chunkId))]
    .slice(0, k)
    .map((chunk, i) => hitOf(chunk, pinnedIds.has(chunk.chunkId), i + 1));
  return ok({ outcome: 'source', results, ...answer });
}
