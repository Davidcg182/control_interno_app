export {
  formatCitation,
  type CorpusCitation,
  documentName,
  type CorpusLocator,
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
export {
  type DocumentChunk,
  type DocumentSectionLocator,
  type LayoutColumn,
  layoutColumns,
  type LayoutLine,
} from '../domain/document-layout.ts';
export {
  type EntityDocument,
  type EntityDocumentKind,
  entityDocumentKinds,
  type EntityDocumentVersion,
} from '../domain/entity-document.ts';
export type {
  ArticleCatalogEntry,
  ArticleTarget,
  CatalogEntry,
  ReferenceTarget,
  SectionCatalogEntry,
  SectionTarget,
} from '../domain/references.ts';
export type { Retirement } from '../domain/retirement.ts';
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
  ingestCorpusFile,
  type IngestCorpusFileInput,
  type IngestCorpusFileOutcome,
  type IngestCorpusFileResult,
} from './ingest-corpus-file.ts';
export {
  type IngestDeps,
  ingestCorpusSource,
  type IngestOutcome,
  type IngestResult,
} from './ingest-corpus-source.ts';
export { listCorpusCandidates } from './list-corpus-candidates.ts';
export { listAvailableRegulations, type RegulationSummary } from './list-regulations.ts';
export {
  registerEntityDocument,
  type RegisterEntityDocumentInput,
  type RegisterEntityDocumentOutcome,
  type RegisterEntityDocumentResult,
} from './register-entity-document.ts';
export { retireCorpusSource, type RetireCorpusSourceInput } from './retire-corpus-source.ts';
export { retireEntityDocument, type RetireEntityDocumentInput } from './retire-entity-document.ts';
export type {
  ChunkFilters,
  ChunkRetriever,
  CorpusCandidate,
  CorpusRepository,
  DocumentLayout,
  DocumentLayoutReader,
  DocumentReadFailure,
  EmbeddingInput,
  EmbeddingModel,
  EntityDocumentRepository,
  EntityDocumentRetirement,
  FetchedSource,
  FetchFailure,
  ParsedRegulation,
  ParseFailure,
  RawSourceStore,
  RegulationParser,
  RetiredSource,
  RetrievedChunk,
  SourceFetcher,
  StoredChunk,
  StoredDocumentChunk,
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
