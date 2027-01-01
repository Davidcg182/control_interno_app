import { type Database, type EntityTransaction, withEntityContext } from '@app/database/client';
import { type SQL, sql } from 'drizzle-orm';
import type {
  ArticleTarget,
  ChunkFilters,
  ChunkRetriever,
  CorpusLocator,
  RetrievedChunk,
  SectionTarget,
} from '../application/index.ts';
import { effectiveDocumentVersions, effectiveVersions } from './effective-versions.ts';

interface ChunkRow extends Record<string, unknown> {
  chunkId: string;
  versionId: string;
  documentCode: string;
  documentTitle: string;
  sourceUrl: string;
  officialVersion: string | null;
  sourceFile: string | null;
  effectiveFrom: string;
  heading: string;
  leadIn: string | null;
  body: string;
  locatorKind: 'article' | 'section' | 'document_section';
  article: string | null;
  literal: string | null;
  numeral: string | null;
  compiledArticle: string | null;
  compiledIn: string | null;
  section: 'preamble' | 'closing' | null;
  path: string | null;
  pages: number[] | null;
  similarity: number;
}

interface DocumentChunkRow extends Record<string, unknown> {
  chunkId: string;
  versionId: string;
  documentCode: string;
  documentTitle: string;
  officialVersion: string;
  sourceFile: string;
  effectiveFrom: string;
  heading: string;
  body: string;
  path: string;
  pages: number[];
  similarity: number;
}

const vectorLiteral = (vector: readonly number[]) => `[${vector.join(',')}]`;

const isArticleTarget = (t: ArticleTarget | SectionTarget): t is ArticleTarget => 'article' in t;

// Articles of a norm and sections of a guide, in one condition: a reference may point to both.
function targetFilter(targets: readonly (ArticleTarget | SectionTarget)[] | undefined): SQL {
  if (!targets) return sql``;
  if (targets.length === 0) return sql`and false`;
  const each = targets.map((t) =>
    isArticleTarget(t)
      ? sql`(s.code = ${t.document} and c.article = ${t.article} and c.compiled_article is null
      ${t.literal ? sql`and c.literal = ${t.literal}` : sql``}
      ${t.numeral ? sql`and c.numeral = ${t.numeral}` : sql``})`
      : sql`(s.code = ${t.document} and c.path = ${t.section})`,
  );
  return sql`and (${sql.join(each, sql` or `)})`;
}

function sectionFilter(targets: readonly SectionTarget[] | undefined): SQL {
  if (!targets) return sql``;
  if (targets.length === 0) return sql`and false`;
  const each = targets.map((t) => sql`(e.code = ${t.document} and c.path = ${t.section})`);
  return sql`and (${sql.join(each, sql` or `)})`;
}

// The closest text above the item with fewer marks than it. A text in the middle of a list is not
// what opens it, so it has to end in ':' or be the beginning of the article.
const leadInOfItem = sql`(
  select case when above.body ~ ':\\s*$' or above.body ~* '^art[íi]culo\\s' then above.body end
    from corpus_chunks above
   where above.version_id = c.version_id and above.article = c.article
     and above.compiled_article is not distinct from c.compiled_article
     and above.ordinal < c.ordinal
     and num_nonnulls(above.literal, above.numeral) < num_nonnulls(c.literal, c.numeral)
   order by above.ordinal desc
   limit 1)`;

// Ordered by the HNSW index (inner product on unit vectors); the effective-version and norm
// filters apply after the index scan, which is why the scan must be iterative.
export const similarChunksQuery = (vector: readonly number[], filters: ChunkFilters): SQL => {
  const q = sql`${vectorLiteral(vector)}::vector`;
  return sql`with ${effectiveVersions(filters.asOf, filters.documentCodes)}
    select c.id as "chunkId", c.version_id as "versionId", s.code as "documentCode",
           s.title as "documentTitle", s.url as "sourceUrl", e.effective_from::text as "effectiveFrom",
           v.official_version as "officialVersion", v.source_file as "sourceFile",
           c.heading, c.body, c.locator_kind as "locatorKind", c.article, c.literal, c.numeral,
           c.compiled_article as "compiledArticle", c.compiled_in as "compiledIn", c.section,
           c.path, c.pages, ${leadInOfItem} as "leadIn",
           -(x.embedding <#> ${q}) as similarity
      from corpus_chunk_embeddings x
      join corpus_chunks c on c.id = x.chunk_id
      join effective e on e.version_id = c.version_id
      join corpus_versions v on v.id = e.version_id
      join corpus_sources s on s.id = e.source_id
     where c.indexable ${targetFilter(filters.targets)}
     order by x.embedding <#> ${q}
     limit ${filters.k}`;
};

// The same search over one entity's documents: its own HNSW index, the entity_id filter applied
// after the scan like the others.
export const similarDocumentChunksQuery = (
  vector: readonly number[],
  entity: NonNullable<ChunkFilters['entity']>,
  filters: ChunkFilters,
): SQL => {
  const q = sql`${vectorLiteral(vector)}::vector`;
  const sections = filters.targets?.filter((t): t is SectionTarget => !isArticleTarget(t));
  return sql`with ${effectiveDocumentVersions(entity.entityId, filters.asOf, entity.documentCodes)}
    select c.id as "chunkId", c.version_id as "versionId", e.code as "documentCode",
           e.title as "documentTitle", e.official_version as "officialVersion",
           e.source_file as "sourceFile", e.effective_from::text as "effectiveFrom",
           c.heading, c.body, c.path, c.pages, -(x.embedding <#> ${q}) as similarity
      from entity_document_chunk_embeddings x
      join entity_document_chunks c on c.id = x.chunk_id and c.entity_id = x.entity_id
      join document_effective e on e.version_id = c.version_id
     where x.entity_id = ${entity.entityId} and c.indexable ${sectionFilter(sections)}
     order by x.embedding <#> ${q}
     limit ${filters.k}`;
};

function locatorOf(row: ChunkRow): CorpusLocator {
  if (row.locatorKind === 'section') return { kind: 'section', section: row.section ?? 'preamble' };
  if (row.locatorKind === 'document_section') {
    return { kind: 'document_section', path: row.path ?? '', pages: row.pages ?? [] };
  }
  return {
    kind: 'article',
    article: row.article ?? '',
    ...(row.literal ? { literal: row.literal } : {}),
    ...(row.numeral ? { numeral: row.numeral } : {}),
    ...(row.compiledArticle ? { compiledArticle: row.compiledArticle } : {}),
    ...(row.compiledIn ? { compiledIn: row.compiledIn } : {}),
  };
}

const corpusChunkOf = (row: ChunkRow): RetrievedChunk => ({
  chunkId: row.chunkId,
  versionId: row.versionId,
  documentCode: row.documentCode,
  documentTitle: row.documentTitle,
  sourceUrl: row.sourceUrl,
  ...(row.officialVersion ? { officialVersion: row.officialVersion } : {}),
  ...(row.sourceFile ? { sourceFile: row.sourceFile } : {}),
  effectiveFrom: row.effectiveFrom,
  heading: row.heading,
  ...(row.leadIn ? { leadIn: row.leadIn } : {}),
  body: row.body,
  locator: locatorOf(row),
  similarity: row.similarity,
});

const documentChunkOf = (row: DocumentChunkRow): RetrievedChunk => ({
  chunkId: row.chunkId,
  versionId: row.versionId,
  documentCode: row.documentCode,
  documentTitle: row.documentTitle,
  officialVersion: row.officialVersion,
  sourceFile: row.sourceFile,
  effectiveFrom: row.effectiveFrom,
  heading: row.heading,
  body: row.body,
  locator: { kind: 'document_section', path: row.path, pages: row.pages },
  similarity: row.similarity,
});

// relaxed_order keeps scanning the index until k rows pass the filters, and may return them
// slightly out of order: they are sorted again here. Measured in S0-03 (38/38 with m = 24).
// Both scores come from the same model on unit vectors, so national and entity chunks mix.
export function createPgvectorChunkRetriever(db: Database): ChunkRetriever {
  const search = async (
    tx: EntityTransaction,
    vector: readonly number[],
    filters: ChunkFilters,
  ): Promise<RetrievedChunk[]> => {
    await tx.execute(sql`set local hnsw.iterative_scan = relaxed_order`);
    const national =
      filters.documentCodes?.length === 0
        ? []
        : (await tx.execute<ChunkRow>(similarChunksQuery(vector, filters), 'objects')).map(
            corpusChunkOf,
          );
    const entity = filters.entity
      ? (
          await tx.execute<DocumentChunkRow>(
            similarDocumentChunksQuery(vector, filters.entity, filters),
            'objects',
          )
        ).map(documentChunkOf)
      : [];
    return [...national, ...entity].sort((a, b) => b.similarity - a.similarity).slice(0, filters.k);
  };

  return {
    searchSimilar: (vector, filters) =>
      filters.entity
        ? withEntityContext(db, filters.entity.entityId, (tx) => search(tx, vector, filters))
        : db.transaction((tx) => search(tx, vector, filters)),
  };
}
