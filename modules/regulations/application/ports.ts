import type { Result } from '@app/kernel/result';
import type { ArticlePrefixes } from '../domain/article-scope.ts';
import type { CorpusChunk } from '../domain/chunking.ts';
import type { Locator } from '../domain/citation.ts';
import type { CorpusSource } from '../domain/corpus-source.ts';
import type {
  CorpusVersion,
  CorpusVersionApproval,
  CorpusVersionDismissal,
} from '../domain/corpus-version.ts';
import type { DocumentChunk, LayoutLine } from '../domain/document-layout.ts';
import type {
  DocumentHistory,
  EntityDocumentAnnulment,
  EntityDocumentRetirement,
} from '../domain/document-history.ts';
import type { EntityDocument, EntityDocumentVersion } from '../domain/entity-document.ts';
import type { CatalogEntry, ReferenceTarget, SectionCatalogEntry } from '../domain/references.ts';
import type { IngestionFailure, RegulationIngestion } from '../domain/regulation-ingestion.ts';
import type {
  PendingRegulationRequest,
  RegulationRequest,
  RequestClosure,
} from '../domain/regulation-request.ts';
import type { RegulationText } from '../domain/regulation-text.ts';
import type { Retirement } from '../domain/retirement.ts';
import type { RegulationsActor } from './actor.ts';

export type FetchFailure =
  | 'not_https'
  | 'host_not_allowed'
  | 'redirect_not_allowed'
  | 'http_status'
  | 'not_html'
  | 'too_large'
  | 'timeout'
  | 'network';

export interface FetchedSource {
  readonly bytes: Uint8Array;
  readonly contentType: string;
}

// The same rule answers before storing a URL and before downloading it.
export interface SourceFetcher {
  isAllowed(url: string): boolean;
  fetch(url: string): Promise<Result<FetchedSource, FetchFailure>>;
}

export type ParseFailure = 'markers_not_found' | 'unknown_entity' | 'no_articles';

export interface ParsedRegulation {
  readonly text: RegulationText;
  // SHA-256 of the normalized text: markup or ads around it do not change it.
  readonly contentSha256: string;
  readonly publisherUpdatedOn?: string;
}

export interface RegulationParser {
  parse(source: FetchedSource): Result<ParsedRegulation, ParseFailure>;
}

// Write-once: the same key with other bytes throws.
export interface RawSourceStore {
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
}

export interface EmbeddingInput {
  readonly title: string;
  readonly text: string;
}

export type EmbeddingFailure = 'embedding_unavailable' | 'embedding_quota_exhausted';

// Fails closed: no answer in time is an error, never an empty or partial result.
export interface EmbeddingModel {
  readonly model: string;
  readonly dimensions: number;
  embedDocuments(
    inputs: readonly EmbeddingInput[],
    signal?: AbortSignal,
  ): Promise<Result<number[][], EmbeddingFailure>>;
  embedQuery(text: string): Promise<Result<number[], EmbeddingFailure>>;
}

export interface StoredChunk extends CorpusChunk {
  readonly id: string;
  readonly versionId: string;
  readonly embedding: readonly number[] | null;
}

export interface CorpusCandidate {
  readonly versionId: string;
  readonly sourceCode: string;
  readonly sourceTitle: string;
  readonly contentSha256: string;
  readonly retrievedAt: string;
  readonly publisherUpdatedOn?: string;
  readonly officialVersion?: string;
  readonly sourceFile?: string;
  readonly pageCount?: number;
  readonly articleCount: number;
  readonly chunkCount: number;
  readonly indexableCount: number;
}

// A source as it applies on a date: the scope is that of its version in force.
export interface EffectiveSource extends CorpusSource {
  readonly versionId: string;
  readonly effectiveFrom: string;
  readonly officialVersion?: string;
}

// The save methods of an event answer whether it was stored: two decisions on one source may arrive
// together, and only the store can tell which one came first. A dismissed version is out of every
// lookup but findVersion and listChunks.
export interface CorpusRepository {
  findSource(code: string): Promise<CorpusSource | null>;
  listSources(): Promise<CorpusSource[]>;
  // False when the code is already registered.
  saveSource(source: CorpusSource): Promise<boolean>;
  // Only the last approved version or a live candidate: a text or scope already replaced can be
  // loaded again.
  findVersionByContent(
    sourceId: string,
    contentSha256: string,
    articlePrefixes: ArticlePrefixes,
  ): Promise<CorpusVersion | null>;
  // One answer per text, null when missing. From any version of the source, dismissed or not: the
  // vector depends only on the heading, the body and the model.
  findEmbeddings(
    sourceId: string,
    model: string,
    texts: readonly Pick<CorpusChunk, 'heading' | 'body'>[],
  ): Promise<(readonly number[] | null)[]>;
  // One transaction: the version, its chunks and their vectors, or nothing. False when
  // findVersionByContent would answer another one.
  saveVersion(
    version: CorpusVersion,
    chunks: readonly StoredChunk[],
    model: string,
  ): Promise<boolean>;
  findVersion(versionId: string): Promise<CorpusVersion | null>;
  // The last version stored for the source, approved or not.
  findLatestVersion(sourceId: string): Promise<CorpusVersion | null>;
  // In the order of the text.
  listChunks(versionId: string): Promise<Pick<CorpusChunk, 'locator' | 'body'>[]>;
  listApprovals(sourceId: string): Promise<CorpusVersionApproval[]>;
  saveApproval(approval: CorpusVersionApproval): Promise<boolean>;
  // Another approval of the last approved version, only while its source is retired.
  saveReactivation(approval: CorpusVersionApproval): Promise<boolean>;
  findDismissal(versionId: string): Promise<CorpusVersionDismissal | null>;
  saveDismissal(dismissal: CorpusVersionDismissal): Promise<boolean>;
  listCandidates(): Promise<CorpusCandidate[]>;
  listRetirements(sourceId: string): Promise<Retirement[]>;
  saveRetirement(retirement: Retirement): Promise<boolean>;
  // Article and guide-section locators of the versions effective on asOf, for the reference reader.
  catalogEntries(filters: { asOf: string }): Promise<CatalogEntry[]>;
  // Sources whose last event on or before asOf is a retirement.
  retiredAt(filters: { asOf: string }): Promise<RetiredSource[]>;
  listEffectiveSources(filters: { asOf: string }): Promise<EffectiveSource[]>;
}

export type IngestionResult = { readonly finishedAt: string } & (
  | { readonly status: 'created' | 'unchanged'; readonly versionId: string }
  | {
      readonly status: 'failed';
      readonly failure: IngestionFailure;
      readonly missingArticles?: readonly string[];
    }
);

// Scoped to the entity of the operator who asks, under its RLS context: an ingestion is work in
// progress, not corpus.
export interface RegulationIngestionRepository {
  // False when the source already has a running one.
  start(ingestion: RegulationIngestion): Promise<boolean>;
  find(entityId: string, ingestionId: string): Promise<RegulationIngestion | null>;
  // Only closes a running one: whoever arrives later changes nothing.
  finish(entityId: string, ingestionId: string, result: IngestionResult): Promise<void>;
  latestBySource(entityId: string): Promise<RegulationIngestion[]>;
}

// Scoped to one entity under its RLS context, but for listPending: the operator answers the
// requests of all of them.
export interface RegulationRequestRepository {
  // False when the id is already stored.
  save(request: PendingRegulationRequest): Promise<boolean>;
  find(entityId: string, requestId: string): Promise<RegulationRequest | null>;
  // The 100 most recent, latest first.
  list(entityId: string): Promise<RegulationRequest[]>;
  // Only a pending one: false when someone closed it before.
  close(entityId: string, requestId: string, closure: RequestClosure): Promise<boolean>;
  // Every pending one of the entity, with the same closure.
  closePending(entityId: string, closure: RequestClosure): Promise<void>;
  // The 200 oldest, oldest first.
  listPending(): Promise<RegulationRequest[]>;
}

export interface IngestionJob {
  readonly entityId: string;
  readonly ingestionId: string;
}

// Starts an ingestion without waiting for it. Launching again one in progress does nothing.
export interface IngestionLauncher {
  launch(job: IngestionJob): Promise<void>;
}

export interface RegulationsActivity {
  id: string;
  entityId: string;
  recordedBy: string;
  origin: 'user';
  action:
    | 'regulations:source:added'
    | 'regulations:source:retired'
    | 'regulations:source:reactivated'
    | 'regulations:ingestion:requested'
    | 'regulations:version:approved'
    | 'regulations:version:dismissed'
    | 'regulations:request:created'
    | 'regulations:request:cancelled'
    | 'regulations:request:fulfilled'
    | 'regulations:request:rejected'
    | 'regulations:document:registered'
    | 'regulations:document:retired'
    | 'regulations:document:annulled';
  subject: {
    type:
      | 'corpus_source'
      | 'corpus_version'
      | 'regulation_ingestion'
      | 'regulation_request'
      | 'entity_document_version'
      | 'entity_document_retirement';
    id: string;
  };
  correlationId?: string;
}

// Consumer port of the platform activity log, as if it crossed the network: plain DTO, no shared
// transaction, idempotent by entry id.
export interface RegulationsActivityLog {
  record(entry: RegulationsActivity): Promise<void>;
}

// Consumer port of the platform: one call for every name, and an unknown entity is just missing.
export interface RegulationsEntityNames {
  namesOf(entityIds: readonly string[]): Promise<{ entityId: string; name: string }[]>;
}

export interface RegulationsAccessPolicy {
  can(actor: RegulationsActor, capability: string): boolean;
}

export interface RetiredSource {
  readonly document: string;
  readonly retiredFrom: string;
}

export type DocumentReadFailure =
  | 'not_a_pdf'
  | 'too_large'
  | 'encrypted'
  | 'too_many_pages'
  | 'no_text'
  // Another file is being read and its turn did not come in time.
  | 'busy'
  | 'timeout'
  | 'unreadable';

export interface DocumentLayout {
  readonly lines: readonly LayoutLine[];
  readonly pageCount: number;
  readonly rawSha256: string;
}

export interface DocumentLayoutReader {
  read(bytes: Uint8Array): Promise<Result<DocumentLayout, DocumentReadFailure>>;
}

export interface StoredDocumentChunk extends DocumentChunk {
  readonly id: string;
  readonly versionId: string;
  readonly embedding: readonly number[] | null;
}

// Every method is scoped to one entity: the adapter filters by entity_id under its RLS context.
export interface EntityDocumentRepository {
  // Annulled events too, by date.
  findHistory(entityId: string, code: string): Promise<DocumentHistory | null>;
  list(entityId: string): Promise<DocumentHistory[]>;
  listCodes(entityId: string): Promise<string[]>;
  // The stored vector of each text, null for the ones the entity never had. Annulled versions
  // count too: a vector depends only on the text and the model.
  findEmbeddings(
    entityId: string,
    model: string,
    texts: readonly { heading: string; body: string }[],
  ): Promise<(readonly number[] | null)[]>;
  // The saves check their rules again under a lock and answer false when another decision arrived
  // first. This one is a single transaction: the document if it is new, the version, its chunks
  // and their vectors.
  saveVersion(
    document: EntityDocument,
    version: EntityDocumentVersion,
    chunks: readonly StoredDocumentChunk[],
    model: string,
  ): Promise<boolean>;
  saveRetirement(document: EntityDocument, retirement: EntityDocumentRetirement): Promise<boolean>;
  saveAnnulment(document: EntityDocument, annulment: EntityDocumentAnnulment): Promise<boolean>;
  // What governs on a date, without what was annulled.
  catalogEntries(filters: { entityId: string; asOf: string }): Promise<SectionCatalogEntry[]>;
  retiredAt(filters: { entityId: string; asOf: string }): Promise<RetiredSource[]>;
}

export interface RetrievedChunk {
  readonly chunkId: string;
  readonly versionId: string;
  readonly documentCode: string;
  readonly documentTitle: string;
  readonly sourceUrl?: string;
  readonly officialVersion?: string;
  readonly sourceFile?: string;
  readonly effectiveFrom: string;
  readonly heading: string;
  // What opens the list this item belongs to: the obligation is often there and not in the item.
  readonly leadIn?: string;
  readonly body: string;
  readonly locator: Locator;
  readonly similarity: number;
}

export interface ChunkFilters {
  readonly asOf: string;
  readonly k: number;
  // National norms: undefined means all of them, an empty list none.
  readonly documentCodes?: readonly string[];
  // The entity's documents take part only with an entity; undefined codes means all of them.
  readonly entity?: { readonly entityId: string; readonly documentCodes?: readonly string[] };
  // Only the chunks these references point to.
  readonly targets?: readonly ReferenceTarget[];
}

// Indexable chunks of the versions effective on asOf, most similar first, national norms and the
// entity's documents mixed by similarity (same model, same scale).
export interface ChunkRetriever {
  searchSimilar(vector: readonly number[], filters: ChunkFilters): Promise<RetrievedChunk[]>;
}
