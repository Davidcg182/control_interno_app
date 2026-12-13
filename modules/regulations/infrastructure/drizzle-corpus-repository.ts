import type { Database } from '@app/database/client';
import { and, desc, eq, sql } from 'drizzle-orm';
import type {
  CatalogEntry,
  CorpusRepository,
  CorpusSource,
  CorpusVersion,
  StoredChunk,
} from '../application/index.ts';
import { effectiveVersions } from './effective-versions.ts';
import {
  corpusChunkEmbeddings,
  corpusChunks,
  corpusSourceRetirements,
  corpusSources,
  corpusVersionApprovals,
  corpusVersions,
} from './regulations.schema.ts';

type SourceRow = typeof corpusSources.$inferSelect;
type VersionRow = Omit<typeof corpusVersions.$inferSelect, 'createdAt'>;

const toSource = (row: SourceRow): CorpusSource => ({
  id: row.id,
  code: row.code,
  title: row.title,
  kind: row.kind,
  url: row.url,
  articlePrefixes: row.articlePrefixes,
  ...(row.compilesInto ? { compilesInto: row.compilesInto } : {}),
});

const toVersion = (row: VersionRow & { sourceCode: string }): CorpusVersion => ({
  id: row.id,
  sourceId: row.sourceId,
  sourceCode: row.sourceCode,
  contentSha256: row.contentSha256,
  rawSha256: row.rawSha256,
  rawObjectKey: row.rawObjectKey,
  retrievedAt: row.retrievedAt.toISOString(),
  ...(row.publisherUpdatedOn ? { publisherUpdatedOn: row.publisherUpdatedOn } : {}),
  articleCount: row.articleCount,
  ...(row.officialVersion ? { officialVersion: row.officialVersion } : {}),
  ...(row.sourceFile ? { sourceFile: row.sourceFile } : {}),
  ...(row.pageCount ? { pageCount: row.pageCount } : {}),
});

const locatorColumns = (locator: StoredChunk['locator']) => {
  if (locator.kind === 'section')
    return { locatorKind: 'section' as const, section: locator.section };
  if (locator.kind === 'document_section') {
    return {
      locatorKind: 'document_section' as const,
      path: locator.path,
      pages: [...locator.pages],
    };
  }
  return {
    locatorKind: 'article' as const,
    article: locator.article,
    literal: locator.literal ?? null,
    numeral: locator.numeral ?? null,
    compiledArticle: locator.compiledArticle ?? null,
    compiledIn: locator.compiledIn ?? null,
  };
};

const presentOnly = <T extends Record<string, unknown>>(row: T) =>
  Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null)) as {
    [K in keyof T]: Exclude<T[K], null>;
  };

interface CatalogRow extends Record<string, unknown> {
  document: string;
  path: string | null;
  article: string;
  literal: string | null;
  numeral: string | null;
  compiledArticle: string | null;
  compiledIn: string | null;
  indexable: boolean;
}

interface RetiredRow extends Record<string, unknown> {
  document: string;
  retiredFrom: string;
}

interface CandidateRow extends Record<string, unknown> {
  versionId: string;
  sourceCode: string;
  sourceTitle: string;
  contentSha256: string;
  retrievedAt: Date | string;
  publisherUpdatedOn: string | null;
  officialVersion: string | null;
  sourceFile: string | null;
  pageCount: number | null;
  articleCount: number;
  chunkCount: number;
  indexableCount: number;
}

// No entity context: the corpus tables have no entity_id and no RLS (see regulations.schema.ts).
export function createDrizzleCorpusRepository(db: Database): CorpusRepository {
  const versionQuery = () =>
    db
      .select({
        id: corpusVersions.id,
        sourceId: corpusVersions.sourceId,
        sourceCode: corpusSources.code,
        contentSha256: corpusVersions.contentSha256,
        rawSha256: corpusVersions.rawSha256,
        rawObjectKey: corpusVersions.rawObjectKey,
        retrievedAt: corpusVersions.retrievedAt,
        publisherUpdatedOn: corpusVersions.publisherUpdatedOn,
        articleCount: corpusVersions.articleCount,
        officialVersion: corpusVersions.officialVersion,
        sourceFile: corpusVersions.sourceFile,
        pageCount: corpusVersions.pageCount,
      })
      .from(corpusVersions)
      .innerJoin(corpusSources, eq(corpusSources.id, corpusVersions.sourceId));

  return {
    findSource: async (code) => {
      const [row] = await db.select().from(corpusSources).where(eq(corpusSources.code, code));
      return row ? toSource(row) : null;
    },
    listSources: async () =>
      (
        await db.select().from(corpusSources).orderBy(corpusSources.createdAt, corpusSources.code)
      ).map(toSource),
    saveSource: async (source) => {
      await db.insert(corpusSources).values({
        id: source.id,
        code: source.code,
        title: source.title,
        kind: source.kind,
        url: source.url,
        articlePrefixes: [...source.articlePrefixes],
        compilesInto: source.compilesInto ?? null,
      });
    },
    findVersionByContent: async (sourceId, contentSha256) => {
      const [row] = await versionQuery().where(
        and(eq(corpusVersions.sourceId, sourceId), eq(corpusVersions.contentSha256, contentSha256)),
      );
      return row ? toVersion(row) : null;
    },
    saveVersion: async (version, chunks, model) => {
      await db.transaction(async (tx) => {
        await tx.insert(corpusVersions).values({
          id: version.id,
          sourceId: version.sourceId,
          contentSha256: version.contentSha256,
          rawSha256: version.rawSha256,
          rawObjectKey: version.rawObjectKey,
          retrievedAt: new Date(version.retrievedAt),
          publisherUpdatedOn: version.publisherUpdatedOn ?? null,
          articleCount: version.articleCount,
          officialVersion: version.officialVersion ?? null,
          sourceFile: version.sourceFile ?? null,
          pageCount: version.pageCount ?? null,
        });
        if (chunks.length === 0) return;
        await tx.insert(corpusChunks).values(
          chunks.map((chunk) => ({
            id: chunk.id,
            versionId: version.id,
            ordinal: chunk.ordinal,
            heading: chunk.heading,
            body: chunk.body,
            indexable: chunk.indexable,
            ...locatorColumns(chunk.locator),
          })),
        );
        const embedded = chunks.flatMap((chunk) =>
          chunk.embedding ? [{ chunkId: chunk.id, model, embedding: [...chunk.embedding] }] : [],
        );
        if (embedded.length > 0) await tx.insert(corpusChunkEmbeddings).values(embedded);
      });
    },
    findVersion: async (versionId) => {
      const [row] = await versionQuery().where(eq(corpusVersions.id, versionId));
      return row ? toVersion(row) : null;
    },
    findLatestVersion: async (sourceId) => {
      const [row] = await versionQuery()
        .where(eq(corpusVersions.sourceId, sourceId))
        .orderBy(desc(corpusVersions.createdAt), desc(corpusVersions.id))
        .limit(1);
      return row ? toVersion(row) : null;
    },
    listApprovals: async (sourceId) =>
      db
        .select({
          versionId: corpusVersionApprovals.versionId,
          sourceId: corpusVersionApprovals.sourceId,
          effectiveFrom: corpusVersionApprovals.effectiveFrom,
          approvedBy: corpusVersionApprovals.approvedBy,
          note: corpusVersionApprovals.note,
        })
        .from(corpusVersionApprovals)
        .where(eq(corpusVersionApprovals.sourceId, sourceId))
        .orderBy(corpusVersionApprovals.effectiveFrom),
    saveApproval: async (approval) => {
      await db.insert(corpusVersionApprovals).values(approval);
    },
    listCandidates: async () => {
      const rows = await db.execute<CandidateRow>(
        sql`select v.id as "versionId", s.code as "sourceCode", s.title as "sourceTitle",
                   v.content_sha256 as "contentSha256", v.retrieved_at as "retrievedAt",
                   v.publisher_updated_on::text as "publisherUpdatedOn", v.article_count as "articleCount",
                   v.official_version as "officialVersion", v.source_file as "sourceFile",
                   v.page_count as "pageCount",
                   (select count(*)::int from corpus_chunks c where c.version_id = v.id) as "chunkCount",
                   (select count(*)::int from corpus_chunks c
                     where c.version_id = v.id and c.indexable) as "indexableCount"
              from corpus_versions v
              join corpus_sources s on s.id = v.source_id
             where not exists (select 1 from corpus_version_approvals a where a.version_id = v.id)
             order by v.created_at, s.code`,
        'objects',
      );
      return rows.map(({ retrievedAt, ...row }) => ({
        ...presentOnly(row),
        retrievedAt: new Date(retrievedAt).toISOString(),
      }));
    },
    listRetirements: async (sourceId) =>
      db
        .select({
          sourceId: corpusSourceRetirements.sourceId,
          retiredFrom: corpusSourceRetirements.retiredFrom,
          retiredBy: corpusSourceRetirements.retiredBy,
          note: corpusSourceRetirements.note,
        })
        .from(corpusSourceRetirements)
        .where(eq(corpusSourceRetirements.sourceId, sourceId))
        .orderBy(corpusSourceRetirements.retiredFrom),
    saveRetirement: async (retirement) => {
      await db.insert(corpusSourceRetirements).values(retirement);
    },
    // Retired on asOf: the last event on or before asOf is a retirement (retirement.ts).
    retiredAt: async ({ asOf }) =>
      db.execute<RetiredRow>(
        sql`select s.code as document, max(r.retired_from)::text as "retiredFrom"
              from corpus_source_retirements r
              join corpus_sources s on s.id = r.source_id
             where r.retired_from <= ${asOf}::date
             group by s.id, s.code
            having max(r.retired_from) > coalesce(
                     (select max(a.effective_from) from corpus_version_approvals a
                       where a.source_id = s.id and a.effective_from <= ${asOf}::date),
                     '-infinity'::date)
             order by s.code`,
        'objects',
      ),
    listEffectiveSources: async ({ asOf }) => {
      const rows = await db.execute<SourceRow>(
        sql`with ${effectiveVersions(asOf)}
            select s.id, s.code, s.title, s.kind, s.url, s.article_prefixes as "articlePrefixes",
                   s.compiles_into as "compilesInto", s.created_at as "createdAt"
              from effective e
              join corpus_sources s on s.id = e.source_id
             order by s.code`,
        'objects',
      );
      return rows.map(toSource);
    },
    catalogEntries: async ({ asOf }) => {
      const rows = await db.execute<CatalogRow>(
        sql`with ${effectiveVersions(asOf)}
            select s.code as document, c.path, c.article, c.literal, c.numeral,
                   c.compiled_article as "compiledArticle", c.compiled_in as "compiledIn", c.indexable
              from effective e
              join corpus_sources s on s.id = e.source_id
              join corpus_chunks c on c.version_id = e.version_id
             where c.locator_kind in ('article', 'document_section')
             order by s.code, c.ordinal`,
        'objects',
      );
      return rows.map(({ path, ...row }): CatalogEntry =>
        path === null
          ? { ...presentOnly(row), indexable: row.indexable }
          : { document: row.document, section: path, indexable: row.indexable, national: true },
      );
    },
  };
}
