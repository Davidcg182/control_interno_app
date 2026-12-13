import { type Database, withEntityContext } from '@app/database/client';
import { and, eq, sql } from 'drizzle-orm';
import type {
  EntityDocument,
  EntityDocumentRepository,
  EntityDocumentVersion,
  SectionCatalogEntry,
} from '../application/index.ts';
import { effectiveDocumentVersions } from './effective-versions.ts';
import {
  entityDocumentChunkEmbeddings,
  entityDocumentChunks,
  entityDocumentRetirements,
  entityDocuments,
  entityDocumentVersions,
} from './regulations.schema.ts';

interface RetiredRow extends Record<string, unknown> {
  document: string;
  retiredFrom: string;
}

// Every query runs under withEntityContext (RLS) and also filters entity_id itself: the double
// barrier of CLAUDE.md.
export function createDrizzleEntityDocumentRepository(db: Database): EntityDocumentRepository {
  const versionColumns = {
    id: entityDocumentVersions.id,
    entityId: entityDocumentVersions.entityId,
    documentId: entityDocumentVersions.documentId,
    documentCode: entityDocuments.code,
    officialVersion: entityDocumentVersions.officialVersion,
    effectiveFrom: entityDocumentVersions.effectiveFrom,
    contentSha256: entityDocumentVersions.contentSha256,
    rawSha256: entityDocumentVersions.rawSha256,
    rawObjectKey: entityDocumentVersions.rawObjectKey,
    sourceFile: entityDocumentVersions.sourceFile,
    pageCount: entityDocumentVersions.pageCount,
    registeredBy: entityDocumentVersions.registeredBy,
    note: entityDocumentVersions.note,
  };

  const versionsWhere = (entityId: string, documentId: string, contentSha256?: string) =>
    withEntityContext(db, entityId, (tx): Promise<EntityDocumentVersion[]> =>
      tx
        .select(versionColumns)
        .from(entityDocumentVersions)
        .innerJoin(
          entityDocuments,
          and(
            eq(entityDocuments.id, entityDocumentVersions.documentId),
            eq(entityDocuments.entityId, entityDocumentVersions.entityId),
          ),
        )
        .where(
          and(
            eq(entityDocumentVersions.entityId, entityId),
            eq(entityDocumentVersions.documentId, documentId),
            contentSha256 ? eq(entityDocumentVersions.contentSha256, contentSha256) : undefined,
          ),
        )
        .orderBy(entityDocumentVersions.effectiveFrom),
    );

  return {
    findDocument: (entityId, code) =>
      withEntityContext(db, entityId, async (tx) => {
        const [row] = await tx
          .select({
            id: entityDocuments.id,
            entityId: entityDocuments.entityId,
            code: entityDocuments.code,
            title: entityDocuments.title,
            kind: entityDocuments.kind,
          })
          .from(entityDocuments)
          .where(and(eq(entityDocuments.entityId, entityId), eq(entityDocuments.code, code)));
        return (row as EntityDocument | undefined) ?? null;
      }),
    listCodes: (entityId) =>
      withEntityContext(db, entityId, async (tx) =>
        (
          await tx
            .select({ code: entityDocuments.code })
            .from(entityDocuments)
            .where(eq(entityDocuments.entityId, entityId))
            .orderBy(entityDocuments.code)
        ).map((r) => r.code),
      ),
    listVersions: (entityId, documentId) => versionsWhere(entityId, documentId),
    listRetirements: (entityId, documentId) =>
      withEntityContext(db, entityId, (tx) =>
        tx
          .select({
            entityId: entityDocumentRetirements.entityId,
            sourceId: entityDocumentRetirements.documentId,
            retiredFrom: entityDocumentRetirements.retiredFrom,
            retiredBy: entityDocumentRetirements.retiredBy,
            note: entityDocumentRetirements.note,
          })
          .from(entityDocumentRetirements)
          .where(
            and(
              eq(entityDocumentRetirements.entityId, entityId),
              eq(entityDocumentRetirements.documentId, documentId),
            ),
          )
          .orderBy(entityDocumentRetirements.retiredFrom),
      ),
    findVersionByContent: async (entityId, documentId, contentSha256) =>
      (await versionsWhere(entityId, documentId, contentSha256))[0] ?? null,
    saveVersion: (document, version, chunks, model) =>
      withEntityContext(db, document.entityId, async (tx) => {
        await tx
          .insert(entityDocuments)
          .values({
            id: document.id,
            entityId: document.entityId,
            code: document.code,
            title: document.title,
            kind: document.kind,
          })
          .onConflictDoNothing({ target: entityDocuments.id });
        await tx.insert(entityDocumentVersions).values({
          id: version.id,
          entityId: version.entityId,
          documentId: version.documentId,
          officialVersion: version.officialVersion,
          effectiveFrom: version.effectiveFrom,
          contentSha256: version.contentSha256,
          rawSha256: version.rawSha256,
          rawObjectKey: version.rawObjectKey,
          sourceFile: version.sourceFile,
          pageCount: version.pageCount,
          registeredBy: version.registeredBy,
          note: version.note,
        });
        if (chunks.length === 0) return;
        await tx.insert(entityDocumentChunks).values(
          chunks.map((chunk) => ({
            id: chunk.id,
            entityId: version.entityId,
            versionId: version.id,
            ordinal: chunk.ordinal,
            heading: chunk.heading,
            body: chunk.body,
            path: chunk.locator.path,
            pages: [...chunk.locator.pages],
            indexable: chunk.indexable,
          })),
        );
        const embedded = chunks.flatMap((chunk) =>
          chunk.embedding
            ? [
                {
                  chunkId: chunk.id,
                  entityId: version.entityId,
                  model,
                  embedding: [...chunk.embedding],
                },
              ]
            : [],
        );
        if (embedded.length > 0) await tx.insert(entityDocumentChunkEmbeddings).values(embedded);
      }),
    saveRetirement: (retirement) =>
      withEntityContext(db, retirement.entityId, async (tx) => {
        await tx.insert(entityDocumentRetirements).values({
          entityId: retirement.entityId,
          documentId: retirement.sourceId,
          retiredFrom: retirement.retiredFrom,
          retiredBy: retirement.retiredBy,
          note: retirement.note,
        });
      }),
    catalogEntries: ({ entityId, asOf }) =>
      withEntityContext(db, entityId, (tx) =>
        tx.execute<SectionCatalogEntry & Record<string, unknown>>(
          sql`with ${effectiveDocumentVersions(entityId, asOf)}
              select e.code as document, c.path as section, c.indexable
                from document_effective e
                join entity_document_chunks c on c.version_id = e.version_id
               where c.entity_id = ${entityId}
               order by e.code, c.ordinal`,
          'objects',
        ),
      ),
    retiredAt: ({ entityId, asOf }) =>
      withEntityContext(db, entityId, (tx) =>
        tx.execute<RetiredRow>(
          sql`select d.code as document, max(r.retired_from)::text as "retiredFrom"
                from entity_document_retirements r
                join entity_documents d on d.id = r.document_id and d.entity_id = r.entity_id
               where r.entity_id = ${entityId} and r.retired_from <= ${asOf}::date
               group by d.id, d.code
              having max(r.retired_from) > coalesce(
                       (select max(v.effective_from) from entity_document_versions v
                         where v.entity_id = ${entityId} and v.document_id = d.id
                           and v.effective_from <= ${asOf}::date),
                       '-infinity'::date)
               order by d.code`,
          'objects',
        ),
      ),
  };
}
