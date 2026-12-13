import type { Result } from '@app/kernel/result';
import type { CorpusChunk } from '../domain/chunking.ts';
import type { Locator } from '../domain/citation.ts';
import type { CorpusSource } from '../domain/corpus-source.ts';
import type { CorpusVersion, CorpusVersionApproval } from '../domain/corpus-version.ts';
import type { DocumentChunk, LayoutLine } from '../domain/document-layout.ts';
import type { EntityDocument, EntityDocumentVersion } from '../domain/entity-document.ts';
import type { CatalogEntry, ReferenceTarget, SectionCatalogEntry } from '../domain/references.ts';
import type { RegulationText } from '../domain/regulation-text.ts';
import type { Retirement } from '../domain/retirement.ts';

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
}

export interface EmbeddingInput {
  readonly title: string;
  readonly text: string;
}

// Fails closed: no answer in time is an error, never an empty or partial result.
export interface EmbeddingModel {
  readonly model: string;
  readonly dimensions: number;
  embedDocuments(
    inputs: readonly EmbeddingInput[],
  ): Promise<Result<number[][], 'embedding_unavailable'>>;
  embedQuery(text: string): Promise<Result<number[], 'embedding_unavailable'>>;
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

export interface CorpusRepository {
  findSource(code: string): Promise<CorpusSource | null>;
  listSources(): Promise<CorpusSource[]>;
  saveSource(source: CorpusSource): Promise<void>;
  findVersionByContent(sourceId: string, contentSha256: string): Promise<CorpusVersion | null>;
  // One transaction: the version, its chunks and their vectors, or nothing.
  saveVersion(version: CorpusVersion, chunks: readonly StoredChunk[], model: string): Promise<void>;
  findVersion(versionId: string): Promise<CorpusVersion | null>;
  // The last version stored for the source, approved or not.
  findLatestVersion(sourceId: string): Promise<CorpusVersion | null>;
  listApprovals(sourceId: string): Promise<CorpusVersionApproval[]>;
  saveApproval(approval: CorpusVersionApproval): Promise<void>;
  listCandidates(): Promise<CorpusCandidate[]>;
  listRetirements(sourceId: string): Promise<Retirement[]>;
  saveRetirement(retirement: Retirement): Promise<void>;
  // Article and guide-section locators of the versions effective on asOf, for the reference reader.
  catalogEntries(filters: { asOf: string }): Promise<CatalogEntry[]>;
  // Sources whose last event on or before asOf is a retirement.
  retiredAt(filters: { asOf: string }): Promise<RetiredSource[]>;
  listEffectiveSources(filters: { asOf: string }): Promise<CorpusSource[]>;
}

export interface RetiredSource {
  readonly document: string;
  readonly retiredFrom: string;
}

export type DocumentReadFailure =
  'not_a_pdf' | 'too_large' | 'encrypted' | 'too_many_pages' | 'no_text' | 'timeout' | 'unreadable';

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

export type EntityDocumentRetirement = Retirement & { readonly entityId: string };

// Every method is scoped to one entity: the adapter filters by entity_id under its RLS context.
export interface EntityDocumentRepository {
  findDocument(entityId: string, code: string): Promise<EntityDocument | null>;
  listCodes(entityId: string): Promise<string[]>;
  listVersions(entityId: string, documentId: string): Promise<EntityDocumentVersion[]>;
  listRetirements(entityId: string, documentId: string): Promise<EntityDocumentRetirement[]>;
  findVersionByContent(
    entityId: string,
    documentId: string,
    contentSha256: string,
  ): Promise<EntityDocumentVersion | null>;
  // One transaction: the document if it is new, the version, its chunks and their vectors.
  saveVersion(
    document: EntityDocument,
    version: EntityDocumentVersion,
    chunks: readonly StoredDocumentChunk[],
    model: string,
  ): Promise<void>;
  saveRetirement(retirement: EntityDocumentRetirement): Promise<void>;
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
