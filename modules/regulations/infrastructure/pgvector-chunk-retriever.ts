import type { Database } from '@app/database/client';
import { type SQL, sql } from 'drizzle-orm';
import type {
  ChunkFilters,
  ChunkRetriever,
  Locator,
  RetrievedChunk,
} from '../application/index.ts';
import { effectiveVersions } from './effective-versions.ts';

interface ChunkRow extends Record<string, unknown> {
  chunkId: string;
  versionId: string;
  documentCode: string;
  documentTitle: string;
  sourceUrl: string;
  effectiveFrom: string;
  heading: string;
  body: string;
  locatorKind: 'article' | 'section';
  article: string | null;
  literal: string | null;
  numeral: string | null;
  compiledArticle: string | null;
  compiledIn: string | null;
  section: 'preamble' | 'closing' | null;
  similarity: number;
}

const vectorLiteral = (vector: readonly number[]) => `[${vector.join(',')}]`;

function targetFilter(targets: ChunkFilters['targets']): SQL {
  if (!targets) return sql``;
  if (targets.length === 0) return sql`and false`;
  const each = targets.map(
    (t) => sql`(s.code = ${t.document} and c.article = ${t.article} and c.compiled_article is null
      ${t.literal ? sql`and c.literal = ${t.literal}` : sql``}
      ${t.numeral ? sql`and c.numeral = ${t.numeral}` : sql``})`,
  );
  return sql`and (${sql.join(each, sql` or `)})`;
}

// Ordered by the HNSW index (inner product on unit vectors); the effective-version and norm
// filters apply after the index scan, which is why the scan must be iterative.
export const similarChunksQuery = (vector: readonly number[], filters: ChunkFilters): SQL => {
  const q = sql`${vectorLiteral(vector)}::vector`;
  return sql`with ${effectiveVersions(filters.asOf, filters.documentCodes)}
    select c.id as "chunkId", c.version_id as "versionId", s.code as "documentCode",
           s.title as "documentTitle", s.url as "sourceUrl", e.effective_from::text as "effectiveFrom",
           c.heading, c.body, c.locator_kind as "locatorKind", c.article, c.literal, c.numeral,
           c.compiled_article as "compiledArticle", c.compiled_in as "compiledIn", c.section,
           -(x.embedding <#> ${q}) as similarity
      from corpus_chunk_embeddings x
      join corpus_chunks c on c.id = x.chunk_id
      join effective e on e.version_id = c.version_id
      join corpus_sources s on s.id = e.source_id
     where c.indexable ${targetFilter(filters.targets)}
     order by x.embedding <#> ${q}
     limit ${filters.k}`;
};

function locatorOf(row: ChunkRow): Locator {
  if (row.locatorKind === 'section') return { kind: 'section', section: row.section ?? 'preamble' };
  return {
    kind: 'article',
    article: row.article ?? '',
    ...(row.literal ? { literal: row.literal } : {}),
    ...(row.numeral ? { numeral: row.numeral } : {}),
    ...(row.compiledArticle ? { compiledArticle: row.compiledArticle } : {}),
    ...(row.compiledIn ? { compiledIn: row.compiledIn } : {}),
  };
}

// relaxed_order keeps scanning the index until k rows pass the filters, and may return them
// slightly out of order: they are sorted again here. Measured in S0-03 (38/38 with m = 24).
export function createPgvectorChunkRetriever(db: Database): ChunkRetriever {
  return {
    searchSimilar: (vector, filters) =>
      db.transaction(async (tx) => {
        await tx.execute(sql`set local hnsw.iterative_scan = relaxed_order`);
        const rows = await tx.execute<ChunkRow>(similarChunksQuery(vector, filters), 'objects');
        return rows
          .map((row): RetrievedChunk => ({
            chunkId: row.chunkId,
            versionId: row.versionId,
            documentCode: row.documentCode,
            documentTitle: row.documentTitle,
            sourceUrl: row.sourceUrl,
            effectiveFrom: row.effectiveFrom,
            heading: row.heading,
            body: row.body,
            locator: locatorOf(row),
            similarity: row.similarity,
          }))
          .sort((a, b) => b.similarity - a.similarity);
      }),
  };
}
