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
export type {
  CorpusVersion,
  CorpusVersionApproval,
  CorpusVersionDismissal,
} from '../domain/corpus-version.ts';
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
export {
  type IngestionFailure,
  ingestionFailures,
  type IngestionFile,
  type IngestionStatus,
  ingestionStatuses,
  type RegulationIngestion,
} from '../domain/regulation-ingestion.ts';
export {
  type PendingRegulationRequest,
  type RegulationRequest,
  type RegulationRequestKind,
  regulationRequestKinds,
  type RegulationRequestStatus,
  regulationRequestStatuses,
  type RequestClosure,
} from '../domain/regulation-request.ts';
export type {
  DocumentHistory,
  EntityDocumentAnnulment,
  EntityDocumentEvent,
  EntityDocumentRetirement,
  StoredDocumentVersion,
} from '../domain/document-history.ts';
export type { Retirement } from '../domain/retirement.ts';
export {
  type ComparedUnit,
  type UnitChange,
  unitChanges,
  type UnitComparison,
} from '../domain/version-comparison.ts';
export type { RegulationsActor } from './actor.ts';
export {
  paragraphOf,
  type RegulationArticle,
  type RegulationParagraph,
  type RegulationSegment,
  type RegulationText,
} from '../domain/regulation-text.ts';
export { addCorpusSource, type AddCorpusSourceInput } from './add-corpus-source.ts';
export { approveCorpusVersion, type ApproveCorpusVersionInput } from './approve-corpus-version.ts';
export { cancelEntityRequests } from './cancel-entity-requests.ts';
export { cancelRegulationRequest } from './cancel-regulation-request.ts';
export { compareCorpusVersion, type CorpusVersionComparison } from './compare-corpus-version.ts';
export {
  type CorpusSourceOverview,
  type CorpusSourceState,
  getCorpusOverview,
} from './corpus-overview.ts';
export {
  createRegulationRequest,
  type CreateRegulationRequestInput,
  type RequestedChange,
} from './create-regulation-request.ts';
export { dismissCorpusVersion, type DismissCorpusVersionInput } from './dismiss-corpus-version.ts';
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
export {
  type EntityRegulationRequest,
  listPendingRegulationRequests,
  listRegulationRequests,
  type PendingRequestOverview,
} from './list-regulation-requests.ts';
export { listRegulationsInForce, type RegulationInForce } from './list-regulations-in-force.ts';
export { listAvailableRegulations, type RegulationSummary } from './list-regulations.ts';
export {
  registerEntityDocument,
  type RegisterEntityDocumentInput,
  type RegisteredEntityDocument,
  type RegisterEntityDocumentResult,
} from './register-entity-document.ts';
export {
  requestIngestion,
  type RequestIngestionDeps,
  type RequestIngestionInput,
} from './request-ingestion.ts';
export { runIngestion, type RunIngestionDeps } from './run-ingestion.ts';
export {
  reactivateCorpusSource,
  type ReactivateCorpusSourceInput,
} from './reactivate-corpus-source.ts';
export { resolveRegulationRequest } from './resolve-regulation-request.ts';
export { retireCorpusSource, type RetireCorpusSourceInput } from './retire-corpus-source.ts';
export {
  annulEntityDocumentEvent,
  type AnnulEntityDocumentEventInput,
} from './annul-entity-document-event.ts';
export {
  type DocumentEventSummary,
  type DocumentStatus,
  documentStatuses,
  type EntityDocumentSummary,
  listEntityDocuments,
} from './list-entity-documents.ts';
export { retireEntityDocument, type RetireEntityDocumentInput } from './retire-entity-document.ts';
export type {
  ChunkFilters,
  ChunkRetriever,
  CorpusCandidate,
  CorpusRepository,
  DocumentLayout,
  DocumentLayoutReader,
  DocumentReadFailure,
  EffectiveSource,
  EmbeddingInput,
  EmbeddingModel,
  EntityDocumentRepository,
  FetchedSource,
  FetchFailure,
  IngestionJob,
  IngestionLauncher,
  IngestionResult,
  ParsedRegulation,
  ParseFailure,
  RawSourceStore,
  RegulationIngestionRepository,
  RegulationParser,
  RegulationRequestRepository,
  RegulationsAccessPolicy,
  RegulationsActivity,
  RegulationsActivityLog,
  RegulationsEntityNames,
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
export { findPassages, type FindPassagesInput, type RegulationPassage } from './find-passages.ts';
export { watchCorpusSources, type WatchReport } from './watch-corpus-sources.ts';
