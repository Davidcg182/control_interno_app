import type { Database, EntityTransaction } from '@app/database/client';
import { and, asc, desc, eq, notExists, type SQL, sql } from 'drizzle-orm';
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
  corpusVersionDismissals,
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

const toLocator = (row: typeof corpusChunks.$inferSelect): StoredChunk['locator'] => {
  if (row.path !== null) {
    return { kind: 'document_section', path: row.path, pages: row.pages ?? [] };
  }
  if (row.article === null) {
    return { kind: 'section', section: row.section === 'closing' ? 'closing' : 'preamble' };
  }
  const { article, literal, numeral, compiledArticle, compiledIn } = row;
  return {
    kind: 'article',
    article,
    ...presentOnly({ literal, numeral, compiledArticle, compiledIn }),
  };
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

  const live = notExists(
    db
      .select({ versionId: corpusVersionDismissals.versionId })
      .from(corpusVersionDismissals)
      .where(eq(corpusVersionDismissals.versionId, corpusVersions.id)),
  );

  // One decision on a source at a time: each write checks again under the lock, because the app
  // cannot lock the rows themselves (FOR UPDATE needs an UPDATE privilege the corpus revokes).
  const decide = <T>(sourceId: string, work: (tx: EntityTransaction) => Promise<T>): Promise<T> =>
    db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${sourceId}, 0))`);
      return work(tx);
    });

  const stored = async (tx: EntityTransaction, insert: SQL): Promise<boolean> =>
    (await tx.execute(insert, 'objects')).length > 0;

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
      const saved = await db
        .insert(corpusSources)
        .values({
          id: source.id,
          code: source.code,
          title: source.title,
          kind: source.kind,
          url: source.url,
          articlePrefixes: [...source.articlePrefixes],
          compilesInto: source.compilesInto ?? null,
        })
        .onConflictDoNothing()
        .returning({ id: corpusSources.id });
      return saved.length > 0;
    },
    findVersionByContent: async (sourceId, contentSha256) => {
      const [row] = await versionQuery().where(
        and(
          eq(corpusVersions.sourceId, sourceId),
          eq(corpusVersions.contentSha256, contentSha256),
          live,
        ),
      );
      return row ? toVersion(row) : null;
    },
    saveVersion: (version, chunks, model) =>
      decide(version.sourceId, async (tx) => {
        const [same] = await tx
          .select({ id: corpusVersions.id })
          .from(corpusVersions)
          .where(
            and(
              eq(corpusVersions.sourceId, version.sourceId),
              eq(corpusVersions.contentSha256, version.contentSha256),
              live,
            ),
          );
        if (same) return false;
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
        if (chunks.length === 0) return true;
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
        return true;
      }),
    findVersion: async (versionId) => {
      const [row] = await versionQuery().where(eq(corpusVersions.id, versionId));
      return row ? toVersion(row) : null;
    },
    findLatestVersion: async (sourceId) => {
      const [row] = await versionQuery()
        .where(and(eq(corpusVersions.sourceId, sourceId), live))
        .orderBy(desc(corpusVersions.createdAt), desc(corpusVersions.id))
        .limit(1);
      return row ? toVersion(row) : null;
    },
    listChunks: async (versionId) =>
      (
        await db
          .select()
          .from(corpusChunks)
          .where(eq(corpusChunks.versionId, versionId))
          .orderBy(asc(corpusChunks.ordinal))
      ).map((row) => ({ locator: toLocator(row), body: row.body })),
    listApprovals: async (sourceId) => {
      const rows = await db
        .select({
          versionId: corpusVersionApprovals.versionId,
          sourceId: corpusVersionApprovals.sourceId,
          effectiveFrom: corpusVersionApprovals.effectiveFrom,
          approvedBy: corpusVersionApprovals.approvedBy,
          approvedByUserId: corpusVersionApprovals.approvedByUserId,
          note: corpusVersionApprovals.note,
        })
        .from(corpusVersionApprovals)
        .where(eq(corpusVersionApprovals.sourceId, sourceId))
        .orderBy(corpusVersionApprovals.effectiveFrom);
      return rows.map(presentOnly);
    },
    saveApproval: (approval) =>
      decide(approval.sourceId, (tx) =>
        stored(
          tx,
          sql`insert into corpus_version_approvals
                (version_id, source_id, effective_from, approved_by, approved_by_user_id, note)
              select ${approval.versionId}::uuid, ${approval.sourceId}::uuid,
                     ${approval.effectiveFrom}::date, ${approval.approvedBy},
                     ${approval.approvedByUserId ?? null}::uuid, ${approval.note}
               where not exists (select 1 from corpus_version_dismissals
                                  where version_id = ${approval.versionId})
                 and not exists (select 1 from corpus_version_approvals
                                  where version_id = ${approval.versionId})
                 and not exists (select 1 from corpus_version_approvals
                                  where source_id = ${approval.sourceId}
                                    and effective_from >= ${approval.effectiveFrom}::date)
                 and not exists (select 1 from corpus_source_retirements
                                  where source_id = ${approval.sourceId}
                                    and retired_from >= ${approval.effectiveFrom}::date)
              returning version_id`,
        ),
      ),
    findDismissal: async (versionId) => {
      const [row] = await db
        .select({
          versionId: corpusVersionDismissals.versionId,
          sourceId: corpusVersionDismissals.sourceId,
          dismissedBy: corpusVersionDismissals.dismissedBy,
          dismissedByUserId: corpusVersionDismissals.dismissedByUserId,
          note: corpusVersionDismissals.note,
        })
        .from(corpusVersionDismissals)
        .where(eq(corpusVersionDismissals.versionId, versionId));
      return row ?? null;
    },
    saveDismissal: (dismissal) =>
      decide(dismissal.sourceId, (tx) =>
        stored(
          tx,
          sql`insert into corpus_version_dismissals
                (version_id, source_id, dismissed_by, dismissed_by_user_id, note)
              select ${dismissal.versionId}::uuid, ${dismissal.sourceId}::uuid,
                     ${dismissal.dismissedBy}, ${dismissal.dismissedByUserId}::uuid, ${dismissal.note}
               where not exists (select 1 from corpus_version_approvals
                                  where version_id = ${dismissal.versionId})
                 and not exists (select 1 from corpus_version_dismissals
                                  where version_id = ${dismissal.versionId})
              returning version_id`,
        ),
      ),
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
               and not exists (select 1 from corpus_version_dismissals d where d.version_id = v.id)
             order by v.created_at, s.code`,
        'objects',
      );
      return rows.map(({ retrievedAt, ...row }) => ({
        ...presentOnly(row),
        retrievedAt: new Date(retrievedAt).toISOString(),
      }));
    },
    listRetirements: async (sourceId) => {
      const rows = await db
        .select({
          sourceId: corpusSourceRetirements.sourceId,
          retiredFrom: corpusSourceRetirements.retiredFrom,
          retiredBy: corpusSourceRetirements.retiredBy,
          retiredByUserId: corpusSourceRetirements.retiredByUserId,
          note: corpusSourceRetirements.note,
        })
        .from(corpusSourceRetirements)
        .where(eq(corpusSourceRetirements.sourceId, sourceId))
        .orderBy(corpusSourceRetirements.retiredFrom);
      return rows.map(presentOnly);
    },
    saveRetirement: (retirement) =>
      decide(retirement.sourceId, (tx) =>
        stored(
          tx,
          sql`insert into corpus_source_retirements
                (source_id, retired_from, retired_by, retired_by_user_id, note)
              select ${retirement.sourceId}::uuid, ${retirement.retiredFrom}::date,
                     ${retirement.retiredBy}, ${retirement.retiredByUserId ?? null}::uuid,
                     ${retirement.note}
               where ${retirement.retiredFrom}::date >
                     (select max(effective_from) from corpus_version_approvals
                       where source_id = ${retirement.sourceId})
                 and not exists (
                       select 1 from corpus_source_retirements
                        where source_id = ${retirement.sourceId}
                          and retired_from > (select max(effective_from) from corpus_version_approvals
                                               where source_id = ${retirement.sourceId}))
              returning source_id`,
        ),
      ),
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
