import { entityScopedTable } from '@app/database/schema';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { corpusSourceKinds } from '../domain/corpus-source.ts';
import { entityDocumentKinds } from '../domain/entity-document.ts';
import { regulationRequestKinds, regulationRequestStatuses } from '../domain/regulation-request.ts';
import { type IngestionFailure, ingestionStatuses } from '../domain/regulation-ingestion.ts';

// The national corpus belongs to no entity: no entity_id and no RLS, on purpose and only for
// these tables (CLAUDE.md, verify-roles keeps the closed list). It also keeps the HNSW index free
// of other entities' rows. Why: docs/diseno/014-F0-10-corpus-normativo.md.

export const corpusSourceKind = pgEnum('corpus_source_kind', corpusSourceKinds);
export const corpusLocatorKind = pgEnum('corpus_locator_kind', [
  'article',
  'section',
  'document_section',
]);

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const corpusSources = pgTable(
  'corpus_sources',
  {
    id: uuid('id').primaryKey(),
    code: text('code').notNull(),
    title: text('title').notNull(),
    kind: corpusSourceKind('kind').notNull(),
    url: text('url').notNull(),
    articlePrefixes: text('article_prefixes').array().notNull(),
    compilesInto: text('compiles_into'),
    createdAt: createdAt(),
  },
  (t) => [
    unique('corpus_sources_code_unique').on(t.code),
    foreignKey({
      name: 'corpus_sources_compiles_into_fk',
      columns: [t.compilesInto],
      foreignColumns: [t.code],
    }),
  ],
);

export const corpusVersions = pgTable(
  'corpus_versions',
  {
    id: uuid('id').primaryKey(),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => corpusSources.id),
    contentSha256: text('content_sha256').notNull(),
    rawSha256: text('raw_sha256').notNull(),
    rawObjectKey: text('raw_object_key').notNull(),
    retrievedAt: timestamp('retrieved_at', { withTimezone: true }).notNull(),
    publisherUpdatedOn: date('publisher_updated_on'),
    articleCount: integer('article_count').notNull(),
    // Null in the versions loaded before each one kept its scope: theirs is the source's.
    articlePrefixes: text('article_prefixes').array(),
    // Only a source loaded from a file (a guide).
    officialVersion: text('official_version'),
    sourceFile: text('source_file'),
    pageCount: integer('page_count'),
    createdAt: createdAt(),
  },
  (t) => [
    // Not unique: a dismissed text can be loaded again. saveVersion keeps a single live one.
    index('corpus_versions_source_content_idx').on(t.sourceId, t.contentSha256),
    unique('corpus_versions_id_source_unique').on(t.id, t.sourceId),
  ],
);

// One approval per version, plus one for each time its source was reactivated with it. Its source
// is the version's own (composite key).
export const corpusVersionApprovals = pgTable(
  'corpus_version_approvals',
  {
    versionId: uuid('version_id').notNull(),
    sourceId: uuid('source_id').notNull(),
    effectiveFrom: date('effective_from').notNull(),
    approvedBy: text('approved_by').notNull(),
    approvedByUserId: uuid('approved_by_user_id'),
    note: text('note').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({
      name: 'corpus_version_approvals_pkey',
      columns: [t.sourceId, t.effectiveFrom],
    }),
    index('corpus_version_approvals_version_idx').on(t.versionId),
    foreignKey({
      name: 'corpus_version_approvals_version_fk',
      columns: [t.versionId, t.sourceId],
      foreignColumns: [corpusVersions.id, corpusVersions.sourceId],
    }),
  ],
);

// The operator's refusal of a candidate, one per version and with its own source like an approval.
export const corpusVersionDismissals = pgTable(
  'corpus_version_dismissals',
  {
    versionId: uuid('version_id').primaryKey(),
    sourceId: uuid('source_id').notNull(),
    dismissedBy: text('dismissed_by').notNull(),
    dismissedByUserId: uuid('dismissed_by_user_id').notNull(),
    note: text('note').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: 'corpus_version_dismissals_version_fk',
      columns: [t.versionId, t.sourceId],
      foreignColumns: [corpusVersions.id, corpusVersions.sourceId],
    }),
  ],
);

// A retirement is an event like an approval: the last event on or before a date decides.
export const corpusSourceRetirements = pgTable(
  'corpus_source_retirements',
  {
    sourceId: uuid('source_id')
      .notNull()
      .references(() => corpusSources.id),
    retiredFrom: date('retired_from').notNull(),
    retiredBy: text('retired_by').notNull(),
    retiredByUserId: uuid('retired_by_user_id'),
    note: text('note').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'corpus_source_retirements_pkey', columns: [t.sourceId, t.retiredFrom] }),
  ],
);

export const regulationIngestionStatus = pgEnum('regulation_ingestion_status', ingestionStatuses);

// Not corpus: work in progress that changes state, so it belongs to the operators' entity and has
// RLS. A few rows a month: no purge job.
export const regulationIngestions = entityScopedTable(
  'regulation_ingestions',
  {
    id: uuid('id').primaryKey(),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => corpusSources.id),
    status: regulationIngestionStatus('status').notNull(),
    failure: text('failure').$type<IngestionFailure>(),
    versionId: uuid('version_id').references(() => corpusVersions.id),
    requestedBy: uuid('requested_by').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    // Only of a source loaded from a file (a guide).
    officialVersion: text('official_version'),
    sourceFile: text('source_file'),
    rawObjectKey: text('raw_object_key'),
    articlePrefixes: text('article_prefixes').array(),
    missingArticles: text('missing_articles').array(),
  },
  (t) => [
    uniqueIndex('regulation_ingestions_running_unique')
      .on(t.sourceId)
      .where(sql`status = 'running'`),
    index('regulation_ingestions_latest_idx').on(t.entityId, t.sourceId, t.startedAt),
  ],
);

export const regulationRequestKind = pgEnum('regulation_request_kind', regulationRequestKinds);
export const regulationRequestStatus = pgEnum(
  'regulation_request_status',
  regulationRequestStatuses,
);

// Not append-only: a request changes state once, and the activity log keeps each fact. A few rows
// a month: no purge job. No foreign key leaves the module.
export const regulationRequests = entityScopedTable(
  'regulation_requests',
  {
    id: uuid('id').primaryKey(),
    kind: regulationRequestKind('kind').notNull(),
    norm: text('norm').notNull(),
    sourceCode: text('source_code'),
    articlePrefixes: text('article_prefixes').array().notNull(),
    reason: text('reason').notNull(),
    requestedBy: uuid('requested_by').notNull(),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull(),
    status: regulationRequestStatus('status').notNull(),
    closureId: uuid('closure_id'),
    closedBy: uuid('closed_by'),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    response: text('response'),
  },
  (t) => [
    index('regulation_requests_entity_idx').on(t.entityId, t.requestedAt),
    index('regulation_requests_pending_idx')
      .on(t.requestedAt)
      .where(sql`status = 'pending'`),
  ],
);

export const corpusChunks = pgTable(
  'corpus_chunks',
  {
    id: uuid('id').primaryKey(),
    versionId: uuid('version_id')
      .notNull()
      .references(() => corpusVersions.id),
    ordinal: integer('ordinal').notNull(),
    heading: text('heading').notNull(),
    body: text('body').notNull(),
    locatorKind: corpusLocatorKind('locator_kind').notNull(),
    article: text('article'),
    literal: text('literal'),
    numeral: text('numeral'),
    compiledArticle: text('compiled_article'),
    compiledIn: text('compiled_in'),
    section: text('section'),
    // A guide's section (locator document_section), like an entity document's.
    path: text('path'),
    pages: integer('pages').array(),
    indexable: boolean('indexable').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('corpus_chunks_version_ordinal_unique').on(t.versionId, t.ordinal),
    index('corpus_chunks_path_idx').on(t.versionId, t.path),
    index('corpus_chunks_locator_idx').on(
      t.versionId,
      t.article,
      t.literal,
      t.numeral,
      t.compiledArticle,
    ),
  ],
);

// Inner product on unit vectors ranks like cosine; m and ef_construction measured in S0-03.
export const corpusChunkEmbeddings = pgTable(
  'corpus_chunk_embeddings',
  {
    chunkId: uuid('chunk_id')
      .primaryKey()
      .references(() => corpusChunks.id),
    model: text('model').notNull(),
    embedding: vector('embedding', { dimensions: 768 }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('corpus_chunk_embeddings_hnsw_idx')
      .using('hnsw', t.embedding.op('vector_ip_ops'))
      .with({ m: 24, ef_construction: 200 }),
  ],
);

// The entity's own procedures and statute: same shape as the corpus, but with entity_id and RLS,
// and every reference between them carries entity_id (packages/database/README.md). No foreign
// key leaves the module: entity ids belong to platform.
export const entityDocumentKind = pgEnum('entity_document_kind', entityDocumentKinds);

export const entityDocuments = entityScopedTable(
  'entity_documents',
  {
    id: uuid('id').primaryKey(),
    code: text('code').notNull(),
    title: text('title').notNull(),
    kind: entityDocumentKind('kind').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('entity_documents_entity_code_unique').on(t.entityId, t.code),
    unique('entity_documents_id_entity_unique').on(t.id, t.entityId),
  ],
);

export const entityDocumentVersions = entityScopedTable(
  'entity_document_versions',
  {
    id: uuid('id').primaryKey(),
    documentId: uuid('document_id').notNull(),
    officialVersion: text('official_version').notNull(),
    effectiveFrom: date('effective_from').notNull(),
    contentSha256: text('content_sha256').notNull(),
    rawSha256: text('raw_sha256').notNull(),
    rawObjectKey: text('raw_object_key').notNull(),
    sourceFile: text('source_file').notNull(),
    pageCount: integer('page_count').notNull(),
    registeredBy: text('registered_by').notNull(),
    // Missing in what was registered by command, before F0-21.
    registeredByUserId: uuid('registered_by_user_id'),
    note: text('note').notNull(),
    createdAt: createdAt(),
  },
  // Neither the text nor the date is unique: an annulled version may be registered again. The
  // repository checks them among the live ones, under a lock.
  (t) => [
    index('entity_document_versions_document_effective_idx').on(t.documentId, t.effectiveFrom),
    unique('entity_document_versions_id_entity_unique').on(t.id, t.entityId),
    foreignKey({
      name: 'entity_document_versions_document_fk',
      columns: [t.documentId, t.entityId],
      foreignColumns: [entityDocuments.id, entityDocuments.entityId],
    }),
  ],
);

export const entityDocumentRetirements = entityScopedTable(
  'entity_document_retirements',
  {
    id: uuid('id').primaryKey(),
    documentId: uuid('document_id').notNull(),
    retiredFrom: date('retired_from').notNull(),
    retiredBy: text('retired_by').notNull(),
    retiredByUserId: uuid('retired_by_user_id'),
    note: text('note').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('entity_document_retirements_id_entity_unique').on(t.id, t.entityId),
    index('entity_document_retirements_document_idx').on(t.documentId, t.retiredFrom),
    foreignKey({
      name: 'entity_document_retirements_document_fk',
      columns: [t.documentId, t.entityId],
      foreignColumns: [entityDocuments.id, entityDocuments.entityId],
    }),
  ],
);

// Of exactly one event, a version or a retirement, and each event at most once.
export const entityDocumentAnnulments = entityScopedTable(
  'entity_document_annulments',
  {
    id: uuid('id').primaryKey(),
    documentId: uuid('document_id').notNull(),
    versionId: uuid('version_id'),
    retirementId: uuid('retirement_id'),
    annulledBy: text('annulled_by').notNull(),
    annulledByUserId: uuid('annulled_by_user_id').notNull(),
    note: text('note').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('entity_document_annulments_version_unique').on(t.versionId),
    unique('entity_document_annulments_retirement_unique').on(t.retirementId),
    check(
      'entity_document_annulments_one_event',
      sql`num_nonnulls(${t.versionId}, ${t.retirementId}) = 1`,
    ),
    foreignKey({
      name: 'entity_document_annulments_document_fk',
      columns: [t.documentId, t.entityId],
      foreignColumns: [entityDocuments.id, entityDocuments.entityId],
    }),
    foreignKey({
      name: 'entity_document_annulments_version_fk',
      columns: [t.versionId, t.entityId],
      foreignColumns: [entityDocumentVersions.id, entityDocumentVersions.entityId],
    }),
    foreignKey({
      name: 'entity_document_annulments_retirement_fk',
      columns: [t.retirementId, t.entityId],
      foreignColumns: [entityDocumentRetirements.id, entityDocumentRetirements.entityId],
    }),
  ],
);

export const entityDocumentChunks = entityScopedTable(
  'entity_document_chunks',
  {
    id: uuid('id').primaryKey(),
    versionId: uuid('version_id').notNull(),
    ordinal: integer('ordinal').notNull(),
    heading: text('heading').notNull(),
    body: text('body').notNull(),
    path: text('path').notNull(),
    pages: integer('pages').array().notNull(),
    indexable: boolean('indexable').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('entity_document_chunks_version_ordinal_unique').on(t.versionId, t.ordinal),
    unique('entity_document_chunks_id_entity_unique').on(t.id, t.entityId),
    index('entity_document_chunks_path_idx').on(t.versionId, t.path),
    foreignKey({
      name: 'entity_document_chunks_version_fk',
      columns: [t.versionId, t.entityId],
      foreignColumns: [entityDocumentVersions.id, entityDocumentVersions.entityId],
    }),
  ],
);

// One HNSW index for every entity, like the corpus: the entity filter applies after the index
// scan, which relaxed_order keeps scanning until k rows pass it.
export const entityDocumentChunkEmbeddings = entityScopedTable(
  'entity_document_chunk_embeddings',
  {
    chunkId: uuid('chunk_id').primaryKey(),
    model: text('model').notNull(),
    embedding: vector('embedding', { dimensions: 768 }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: 'entity_document_chunk_embeddings_chunk_fk',
      columns: [t.chunkId, t.entityId],
      foreignColumns: [entityDocumentChunks.id, entityDocumentChunks.entityId],
    }),
    index('entity_document_chunk_embeddings_hnsw_idx')
      .using('hnsw', t.embedding.op('vector_ip_ops'))
      .with({ m: 24, ef_construction: 200 }),
  ],
);
