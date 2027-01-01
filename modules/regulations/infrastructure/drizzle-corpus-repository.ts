import type { Database, EntityTransaction } from '@app/database/client';
import { and, asc, desc, eq, notExists, type SQL, sql } from 'drizzle-orm';
import type {
  CatalogEntry,
  CorpusRepository,
  CorpusSource,
  CorpusVersion,
  StoredChunk,
} from '../application/index.ts';
import {
  type ArticlePrefixes,
  normalizeArticlePrefixes,
  sameArticlePrefixes,
} from '../domain/article-scope.ts';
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
type VersionRow = Omit<typeof corpusVersions.$inferSelect, 'createdAt'> & {
  sourceCode: string;
  sourcePrefixes: string[];
};

// The first scopes were stored ending in a dot, and those rows cannot be updated.
function scopeOf(stored: readonly string[]): string[] {
  const scope = normalizeArticlePrefixes(stored);
  if (!scope.ok) throw new Error(`Stored scope: ${scope.error}`);
  return scope.value;
}

const toSource = (row: SourceRow): CorpusSource => ({
  id: row.id,
  code: row.code,
  title: row.title,
  kind: row.kind,
  url: row.url,
  articlePrefixes: scopeOf(row.articlePrefixes),
  ...(row.compilesInto ? { compilesInto: row.compilesInto } : {}),
});

const toVersion = (row: VersionRow): CorpusVersion => ({
  id: row.id,
  sourceId: row.sourceId,
  sourceCode: row.sourceCode,
  contentSha256: row.contentSha256,
  rawSha256: row.rawSha256,
  rawObjectKey: row.rawObjectKey,
  retrievedAt: row.retrievedAt.toISOString(),
  ...(row.publisherUpdatedOn ? { publisherUpdatedOn: row.publisherUpdatedOn } : {}),
  articleCount: row.articleCount,
  articlePrefixes: scopeOf(row.articlePrefixes ?? row.sourcePrefixes),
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

interface EffectiveSourceRow extends SourceRow, Record<string, unknown> {
  versionId: string;
  effectiveFrom: string;
  officialVersion: string | null;
}

interface EmbeddingRow extends Record<string, unknown> {
  position: number;
  embedding: string;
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
  const versionQuery = (executor: Database | EntityTransaction = db) =>
    executor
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
        articlePrefixes: corpusVersions.articlePrefixes,
        sourcePrefixes: corpusSources.articlePrefixes,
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

  const candidateOrLastApproved = sql`(
    not exists (select 1 from corpus_version_approvals a where a.version_id = ${corpusVersions.id})
    or ${corpusVersions.id} = (select a.version_id from corpus_version_approvals a
                                where a.source_id = ${corpusVersions.sourceId}
                                order by a.effective_from desc limit 1))`;

  const versionByContent = async (
    executor: Database | EntityTransaction,
    sourceId: string,
    contentSha256: string,
    articlePrefixes: ArticlePrefixes,
  ): Promise<CorpusVersion | null> => {
    const rows = await versionQuery(executor).where(
      and(
        eq(corpusVersions.sourceId, sourceId),
        eq(corpusVersions.contentSha256, contentSha256),
        live,
        candidateOrLastApproved,
      ),
    );
    const sameText = rows.map(toVersion);
    return sameText.find((v) => sameArticlePrefixes(v.articlePrefixes, articlePrefixes)) ?? null;
  };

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
    findVersionByContent: (sourceId, contentSha256, articlePrefixes) =>
      versionByContent(db, sourceId, contentSha256, articlePrefixes),
    findEmbeddings: async (sourceId, model, texts) => {
      const wanted = texts.map(({ heading, body }, position) => ({ position, heading, body }));
      const rows = await db.execute<EmbeddingRow>(
        sql`select distinct on (t.position) t.position, e.embedding::text as embedding
              from jsonb_to_recordset(${JSON.stringify(wanted)}::jsonb)
                   as t(position int, heading text, body text)
              join corpus_chunks c on c.heading = t.heading and c.body = t.body
              join corpus_versions v on v.id = c.version_id and v.source_id = ${sourceId}
              join corpus_chunk_embeddings e on e.chunk_id = c.id and e.model = ${model}
             order by t.position`,
        'objects',
      );
      const found = new Map(rows.map((r) => [r.position, JSON.parse(r.embedding) as number[]]));
      return texts.map((_text, position) => found.get(position) ?? null);
    },
    saveVersion: (version, chunks, model) =>
      decide(version.sourceId, async (tx) => {
        const { sourceId, contentSha256, articlePrefixes } = version;
        if (await versionByContent(tx, sourceId, contentSha256, articlePrefixes)) return false;
        await tx.insert(corpusVersions).values({
          id: version.id,
          sourceId: version.sourceId,
          contentSha256: version.contentSha256,
          rawSha256: version.rawSha256,
          rawObjectKey: version.rawObjectKey,
          retrievedAt: new Date(version.retrievedAt),
          publisherUpdatedOn: version.publisherUpdatedOn ?? null,
          articleCount: version.articleCount,
          articlePrefixes: [...version.articlePrefixes],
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
    saveReactivation: (approval) =>
      decide(approval.sourceId, (tx) =>
        stored(
          tx,
          sql`insert into corpus_version_approvals
                (version_id, source_id, effective_from, approved_by, approved_by_user_id, note)
              select l.version_id, l.source_id, ${approval.effectiveFrom}::date,
                     ${approval.approvedBy}, ${approval.approvedByUserId ?? null}::uuid, ${approval.note}
                from (select * from corpus_version_approvals
                       where source_id = ${approval.sourceId}
                       order by effective_from desc limit 1) l
                join (select max(retired_from) as retired_from from corpus_source_retirements
                       where source_id = ${approval.sourceId}) r
                  on r.retired_from > l.effective_from
               where l.version_id = ${approval.versionId}
                 and ${approval.effectiveFrom}::date > r.retired_from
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
      const rows = await db.execute<EffectiveSourceRow>(
        sql`with ${effectiveVersions(asOf)}
            select s.id, s.code, s.title, s.kind, s.url, s.compiles_into as "compilesInto",
                   coalesce(v.article_prefixes, s.article_prefixes) as "articlePrefixes",
                   e.version_id as "versionId", e.effective_from::text as "effectiveFrom",
                   v.official_version as "officialVersion", s.created_at as "createdAt"
              from effective e
              join corpus_sources s on s.id = e.source_id
              join corpus_versions v on v.id = e.version_id
             order by s.code`,
        'objects',
      );
      return rows.map((row) => ({
        ...toSource(row),
        versionId: row.versionId,
        effectiveFrom: row.effectiveFrom,
        ...(row.officialVersion ? { officialVersion: row.officialVersion } : {}),
      }));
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
