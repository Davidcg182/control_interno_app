export {
  formatCitation,
  type CorpusCitation,
  documentName,
  type Locator,
} from '../domain/citation.ts';
export type { CorpusChunk } from '../domain/chunking.ts';
export {
  corpusSourceKinds,
  type CorpusSource,
  type CorpusSourceKind,
} from '../domain/corpus-source.ts';
export type { CorpusVersion, CorpusVersionApproval } from '../domain/corpus-version.ts';
export { describeNoSource, type NoSourceReason, noSourceReasonCodes } from '../domain/no-source.ts';
export type { CatalogEntry, ReferenceTarget } from '../domain/references.ts';
export {
  paragraphOf,
  type RegulationArticle,
  type RegulationParagraph,
  type RegulationSegment,
  type RegulationText,
} from '../domain/regulation-text.ts';
export { addCorpusSource, type AddCorpusSourceInput } from './add-corpus-source.ts';
export { approveCorpusVersion, type ApproveCorpusVersionInput } from './approve-corpus-version.ts';
export {
  type IngestDeps,
  ingestCorpusSource,
  type IngestOutcome,
  type IngestResult,
} from './ingest-corpus-source.ts';
export { listCorpusCandidates } from './list-corpus-candidates.ts';
export type {
  ChunkFilters,
  ChunkRetriever,
  CorpusCandidate,
  CorpusRepository,
  EmbeddingInput,
  EmbeddingModel,
  FetchedSource,
  FetchFailure,
  ParsedRegulation,
  ParseFailure,
  RawSourceStore,
  RegulationParser,
  RetrievedChunk,
  SourceFetcher,
  StoredChunk,
} from './ports.ts';
export { type CorpusRetrievalProfile, corpusRetrievalProfile } from './retrieval-profile.ts';
export {
  type CorpusSearchHit,
  type CorpusSearchResult,
  searchCorpus,
  type SearchCorpusError,
  type SearchCorpusInput,
} from './search-corpus.ts';
export { watchCorpusSources, type WatchReport } from './watch-corpus-sources.ts';
