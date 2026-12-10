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
import type { ChunkRetriever, CorpusRepository, EmbeddingModel, RetrievedChunk } from './ports.ts';
import type { CorpusRetrievalProfile } from './retrieval-profile.ts';

export interface SearchCorpusInput {
  query: string;
  asOf: string;
  documentCodes?: readonly string[];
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
  | 'embedding_unavailable';

const maxQueryLength = 1000;
const maxK = 10;

function hitOf(chunk: RetrievedChunk, viaReference: boolean, rank: number): CorpusSearchHit {
  const citation = {
    documentCode: chunk.documentCode,
    documentTitle: chunk.documentTitle,
    versionId: chunk.versionId,
    effectiveFrom: chunk.effectiveFrom,
    locator: chunk.locator,
    sourceUrl: chunk.sourceUrl,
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

// Reference reader + vector search over the versions effective on asOf (S0-03, vector-ref). A
// reference to something the corpus lacks is settled before calling the model; a model that
// does not answer is an error, never "no source" nor a partial answer.
export async function searchCorpus(
  deps: {
    corpus: CorpusRepository;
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
  const { asOf, documentCodes } = input;
  if (!isCalendarDate(asOf)) return err('invalid_as_of');
  if (documentCodes?.some((code) => !corpusSourceCode.test(code))) {
    return err('invalid_document_code');
  }
  const filters = { asOf, ...(documentCodes ? { documentCodes } : {}) };
  const answer = { profileId: deps.profile.id, asOf };

  const reference = parseReferences(query)[0];
  let resolution: Resolution | undefined;
  if (reference) {
    const catalog = buildReferenceCatalog(await deps.corpus.catalogEntries(filters));
    resolution = resolveReference(reference, catalog);
    if (resolution.status === 'missing') {
      return ok({ outcome: 'no_source', reason: resolution.reason, ...answer });
    }
  }

  const vector = await deps.embedder.embedQuery(query);
  if (!vector.ok) return vector;
  const targets = resolution?.status === 'found' ? resolution.targets : [];
  const pinned =
    targets.length > 0
      ? await deps.retriever.searchSimilar(vector.value, { ...filters, k, targets })
      : [];
  const scope =
    resolution?.status === 'found' && resolution.documents
      ? { documentCodes: resolution.documents }
      : {};
  const similar = await deps.retriever.searchSimilar(vector.value, { ...filters, ...scope, k });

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
