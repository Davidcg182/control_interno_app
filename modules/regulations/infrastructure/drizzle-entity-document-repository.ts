import { type Database, type EntityTransaction, withEntityContext } from '@app/database/client';
import { and, asc, eq, sql } from 'drizzle-orm';
import type {
  DocumentHistory,
  EntityDocument,
  EntityDocumentAnnulment,
  EntityDocumentRepository,
  SectionCatalogEntry,
} from '../application/index.ts';
import {
  checkDocumentAnnulment,
  checkDocumentRegistration,
  liveHistory,
} from '../domain/document-history.ts';
import { checkRetirement } from '../domain/retirement.ts';
import { effectiveDocumentVersions, isLive } from './effective-versions.ts';
import {
  entityDocumentAnnulments,
  entityDocumentChunkEmbeddings,
  entityDocumentChunks,
  entityDocumentRetirements,
  entityDocuments,
  entityDocumentVersions,
} from './regulations.schema.ts';

interface EmbeddingRow extends Record<string, unknown> {
  position: number;
  embedding: string;
}

interface RetiredRow extends Record<string, unknown> {
  document: string;
  retiredFrom: string;
}

const signedBy = <K extends string>(key: K, userId: string | null) =>
  (userId === null ? {} : { [key]: userId }) as Partial<Record<K, string>>;

async function historiesOf(
  tx: EntityTransaction,
  entityId: string,
  code?: string,
): Promise<DocumentHistory[]> {
  const documents = await tx
    .select({
      id: entityDocuments.id,
      entityId: entityDocuments.entityId,
      code: entityDocuments.code,
      title: entityDocuments.title,
      kind: entityDocuments.kind,
    })
    .from(entityDocuments)
    .where(
      and(
        eq(entityDocuments.entityId, entityId),
        code ? eq(entityDocuments.code, code) : undefined,
      ),
    )
    .orderBy(asc(entityDocuments.code));
  const [only] = documents;
  if (!only) return [];
  // One form asks for one document; the list, for them all.
  const ofDocument = code ? only.id : undefined;
  const versions = await tx
    .select({
      version: entityDocumentVersions,
      sectionCount: sql<number>`(
        select count(*)::int from ${entityDocumentChunks} c
         where c.entity_id = ${entityId} and c.version_id = entity_document_versions.id
           and c.indexable)`,
    })
    .from(entityDocumentVersions)
    .where(
      and(
        eq(entityDocumentVersions.entityId, entityId),
        ofDocument ? eq(entityDocumentVersions.documentId, ofDocument) : undefined,
      ),
    )
    .orderBy(asc(entityDocumentVersions.effectiveFrom), asc(entityDocumentVersions.createdAt));
  const retirements = await tx
    .select()
    .from(entityDocumentRetirements)
    .where(
      and(
        eq(entityDocumentRetirements.entityId, entityId),
        ofDocument ? eq(entityDocumentRetirements.documentId, ofDocument) : undefined,
      ),
    )
    .orderBy(asc(entityDocumentRetirements.retiredFrom), asc(entityDocumentRetirements.createdAt));
  const annulments = await tx
    .select()
    .from(entityDocumentAnnulments)
    .where(
      and(
        eq(entityDocumentAnnulments.entityId, entityId),
        ofDocument ? eq(entityDocumentAnnulments.documentId, ofDocument) : undefined,
      ),
    )
    .orderBy(asc(entityDocumentAnnulments.createdAt));

  return documents.map((document) => ({
    document,
    versions: versions
      .filter(({ version }) => version.documentId === document.id)
      .map(({ version, sectionCount }) => ({
        id: version.id,
        entityId,
        documentId: document.id,
        documentCode: document.code,
        officialVersion: version.officialVersion,
        effectiveFrom: version.effectiveFrom,
        contentSha256: version.contentSha256,
        rawSha256: version.rawSha256,
        rawObjectKey: version.rawObjectKey,
        sourceFile: version.sourceFile,
        pageCount: version.pageCount,
        registeredBy: version.registeredBy,
        ...signedBy('registeredByUserId', version.registeredByUserId),
        note: version.note,
        sectionCount,
      })),
    retirements: retirements
      .filter((r) => r.documentId === document.id)
      .map((r) => ({
        id: r.id,
        entityId,
        sourceId: document.id,
        retiredFrom: r.retiredFrom,
        retiredBy: r.retiredBy,
        ...signedBy('retiredByUserId', r.retiredByUserId),
        note: r.note,
      })),
    annulments: annulments
      .filter((a) => a.documentId === document.id)
      .map((a) => ({
        id: a.id,
        entityId,
        documentId: document.id,
        event: eventOf(a),
        annulledBy: a.annulledBy,
        annulledByUserId: a.annulledByUserId,
        note: a.note,
      })),
  }));
}

function eventOf(row: {
  versionId: string | null;
  retirementId: string | null;
}): EntityDocumentAnnulment['event'] {
  if (row.versionId) return { type: 'version', id: row.versionId };
  return { type: 'retirement', id: row.retirementId ?? '' };
}

// Every query runs under withEntityContext (RLS) and also filters entity_id itself: the double
// barrier of CLAUDE.md.
export function createDrizzleEntityDocumentRepository(db: Database): EntityDocumentRepository {
  const findHistory = async (tx: EntityTransaction, entityId: string, code: string) =>
    (await historiesOf(tx, entityId, code))[0] ?? null;

  // One decision on a document at a time: each write checks again under the lock, because the app
  // cannot lock the rows themselves (FOR UPDATE needs an UPDATE privilege these tables revoke).
  const decide = (
    { entityId, code }: EntityDocument,
    work: (tx: EntityTransaction, history: DocumentHistory | null) => Promise<boolean>,
  ): Promise<boolean> =>
    withEntityContext(db, entityId, async (tx) => {
      const key = `${entityId}:${code}`;
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
      return work(tx, await findHistory(tx, entityId, code));
    });

  return {
    findHistory: (entityId, code) =>
      withEntityContext(db, entityId, (tx) => findHistory(tx, entityId, code)),
    list: (entityId) => withEntityContext(db, entityId, (tx) => historiesOf(tx, entityId)),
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
    findEmbeddings: (entityId, model, texts) =>
      withEntityContext(db, entityId, async (tx) => {
        const wanted = texts.map(({ heading, body }, position) => ({ position, heading, body }));
        const rows = await tx.execute<EmbeddingRow>(
          sql`select distinct on (t.position) t.position, e.embedding::text as embedding
                from jsonb_to_recordset(${JSON.stringify(wanted)}::jsonb)
                     as t(position int, heading text, body text)
                join entity_document_chunks c on c.entity_id = ${entityId}
                 and c.heading = t.heading and c.body = t.body
                join entity_document_chunk_embeddings e on e.entity_id = c.entity_id
                 and e.chunk_id = c.id and e.model = ${model}
               order by t.position`,
          'objects',
        );
        const found = new Map(rows.map((r) => [r.position, JSON.parse(r.embedding) as number[]]));
        return texts.map((_text, position) => found.get(position) ?? null);
      }),
    saveVersion: (document, version, chunks, model) =>
      decide(document, async (tx, history) => {
        if (history && history.document.id !== document.id) return false;
        const checked = checkDocumentRegistration(history, version);
        if (!checked.ok || checked.value.status === 'repeated') return false;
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
          registeredByUserId: version.registeredByUserId,
          note: version.note,
        });
        if (chunks.length === 0) return true;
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
        return true;
      }),
    saveRetirement: (document, retirement) =>
      decide(document, async (tx, history) => {
        if (!history) return false;
        const { versions, retirements } = liveHistory(history);
        const checked = checkRetirement(versions, retirements, retirement);
        if (!checked.ok || checked.value.status === 'repeated') return false;
        await tx.insert(entityDocumentRetirements).values({
          id: retirement.id,
          entityId: document.entityId,
          documentId: document.id,
          retiredFrom: retirement.retiredFrom,
          retiredBy: retirement.retiredBy,
          retiredByUserId: retirement.retiredByUserId,
          note: retirement.note,
        });
        return true;
      }),
    saveAnnulment: (document, annulment) =>
      decide(document, async (tx, history) => {
        if (!history) return false;
        const checked = checkDocumentAnnulment(history, annulment);
        if (!checked.ok || checked.value.status === 'repeated') return false;
        const { type, id } = annulment.event;
        await tx.insert(entityDocumentAnnulments).values({
          id: annulment.id,
          entityId: document.entityId,
          documentId: document.id,
          ...(type === 'version' ? { versionId: id } : { retirementId: id }),
          annulledBy: annulment.annulledBy,
          annulledByUserId: annulment.annulledByUserId,
          note: annulment.note,
        });
        return true;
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
                 and ${isLive(entityId, sql`a.retirement_id = r.id`)}
               group by d.id, d.code
              having max(r.retired_from) > coalesce(
                       (select max(v.effective_from) from entity_document_versions v
                         where v.entity_id = ${entityId} and v.document_id = d.id
                           and v.effective_from <= ${asOf}::date
                           and ${isLive(entityId, sql`a.version_id = v.id`)}),
                       '-infinity'::date)
               order by d.code`,
          'objects',
        ),
      ),
  };
}
