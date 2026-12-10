import {
  boolean,
  date,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';
import { corpusSourceKinds } from '../domain/corpus-source.ts';

// The national corpus belongs to no entity: no entity_id and no RLS, on purpose and only for
// these tables (CLAUDE.md, verify-roles keeps the closed list). It also keeps the HNSW index free
// of other entities' rows. Why: docs/diseno/014-F0-10-corpus-normativo.md.

export const corpusSourceKind = pgEnum('corpus_source_kind', corpusSourceKinds);
export const corpusLocatorKind = pgEnum('corpus_locator_kind', ['article', 'section']);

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
    createdAt: createdAt(),
  },
  (t) => [
    unique('corpus_versions_source_content_unique').on(t.sourceId, t.contentSha256),
    unique('corpus_versions_id_source_unique').on(t.id, t.sourceId),
  ],
);

// One approval per version, and the approval's source is the version's own (composite key).
export const corpusVersionApprovals = pgTable(
  'corpus_version_approvals',
  {
    versionId: uuid('version_id').primaryKey(),
    sourceId: uuid('source_id').notNull(),
    effectiveFrom: date('effective_from').notNull(),
    approvedBy: text('approved_by').notNull(),
    note: text('note').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('corpus_version_approvals_source_effective_unique').on(t.sourceId, t.effectiveFrom),
    foreignKey({
      name: 'corpus_version_approvals_version_fk',
      columns: [t.versionId, t.sourceId],
      foreignColumns: [corpusVersions.id, corpusVersions.sourceId],
    }),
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
    indexable: boolean('indexable').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('corpus_chunks_version_ordinal_unique').on(t.versionId, t.ordinal),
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
