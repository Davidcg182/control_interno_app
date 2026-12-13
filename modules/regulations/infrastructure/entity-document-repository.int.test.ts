import { withEntityContext } from '@app/database/client';
import {
  newEntityId,
  ownerPool,
  ownerQueryWithoutLockWaits,
  runtimeDatabase,
} from '@app/database/testing';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { axis } from './corpus-test-data.ts';
import { createDrizzleEntityDocumentRepository } from './drizzle-entity-document-repository.ts';
import { newDocument, newDocumentChunk, newDocumentVersion } from './entity-document-test-data.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();
const documents = createDrizzleEntityDocumentRepository(db);

afterAll(async () => {
  await close();
  await owner.end();
});

const countsOf = async (versionId: string) => {
  const { rows } = await owner.query<{ versions: number; chunks: number; embeddings: number }>(
    `select (select count(*)::int from entity_document_versions where id = $1) as versions,
            (select count(*)::int from entity_document_chunks where version_id = $1) as chunks,
            (select count(*)::int from entity_document_chunk_embeddings e
               join entity_document_chunks c on c.id = e.chunk_id where c.version_id = $1) as embeddings`,
    [versionId],
  );
  return rows[0];
};

async function plantDocument(entityId = newEntityId(), effectiveFrom = '2024-09-09') {
  const document = newDocument(entityId);
  const version = newDocumentVersion(document, { effectiveFrom });
  const chunks = [
    newDocumentChunk(version, 0, 'Encabezado', null),
    newDocumentChunk(version, 1, '1. OBJETIVO', axis(0)),
    newDocumentChunk(version, 2, '5. CONTENIDO › Actividad 8 «Reunión de cierre»', axis(1)),
  ];
  await documents.saveVersion(document, version, chunks, 'gemini-embedding-2');
  return { entityId, document, version, chunks };
}

const retire = (entityId: string, sourceId: string, retiredFrom: string) =>
  documents.saveRetirement({
    entityId,
    sourceId,
    retiredFrom,
    retiredBy: 'Operador',
    note: 'Nueva versión',
  });

describe('Drizzle entity document repository', () => {
  it('saves the document with its first version, chunks and vectors, and reads them back', async () => {
    const { entityId, document, version, chunks } = await plantDocument();

    expect(await countsOf(version.id)).toEqual({ versions: 1, chunks: 3, embeddings: 2 });
    expect(await documents.findDocument(entityId, document.code)).toEqual(document);
    expect(await documents.findDocument(entityId, 'PR-XX-99')).toBeNull();
    expect(await documents.listCodes(entityId)).toEqual([document.code]);
    expect(await documents.listVersions(entityId, document.id)).toEqual([version]);
    expect(
      await documents.findVersionByContent(entityId, document.id, version.contentSha256),
    ).toEqual(version);
    expect(await documents.findVersionByContent(entityId, document.id, 'd'.repeat(64))).toBeNull();
    const { rows } = await owner.query<{ pages: number[]; dims: number }>(
      `select c.pages, vector_dims(e.embedding) as dims from entity_document_chunks c
         join entity_document_chunk_embeddings e on e.chunk_id = c.id where c.id = $1`,
      [chunks[2]?.id],
    );
    expect(rows).toEqual([{ pages: [8, 9], dims: 768 }]);
  });

  it('adds a second version to a known document without inserting it again', async () => {
    const { entityId, document } = await plantDocument();
    const second = newDocumentVersion(document, {
      effectiveFrom: '2025-01-01',
      contentSha256: 'e'.repeat(64),
    });

    await documents.saveVersion(document, second, [], 'gemini-embedding-2');

    expect((await documents.listVersions(entityId, document.id)).map((v) => v.id)).toContain(
      second.id,
    );
  });

  it('saves all or nothing: a failure midway leaves neither the document nor the version', async () => {
    const entityId = newEntityId();
    const document = newDocument(entityId);
    const version = newDocumentVersion(document);
    const wrongSize = newDocumentChunk(version, 0, '1. OBJETIVO', [1, 0, 0]);

    await expect(
      documents.saveVersion(document, version, [wrongSize], 'gemini-embedding-2'),
    ).rejects.toThrow();

    expect(await countsOf(version.id)).toEqual({ versions: 0, chunks: 0, embeddings: 0 });
    expect(await documents.findDocument(entityId, document.code)).toBeNull();
  });

  it('rejects a second version with the same text of a document', async () => {
    const { document, version } = await plantDocument();

    await expect(
      documents.saveVersion(
        document,
        newDocumentVersion(document, {
          effectiveFrom: '2025-01-01',
          contentSha256: version.contentSha256,
        }),
        [],
        'm',
      ),
    ).rejects.toMatchObject({
      cause: { constraint: 'entity_document_versions_document_content_unique' },
    });
  });

  it('reads the section catalog and the retired documents on a date (CA6)', async () => {
    const { entityId, document } = await plantDocument();

    expect(await documents.catalogEntries({ entityId, asOf: '2024-09-08' })).toEqual([]);
    expect(await documents.catalogEntries({ entityId, asOf: '2024-09-09' })).toEqual([
      { document: document.code, section: 'Encabezado', indexable: false },
      { document: document.code, section: '1. OBJETIVO', indexable: true },
      {
        document: document.code,
        section: '5. CONTENIDO › Actividad 8 «Reunión de cierre»',
        indexable: true,
      },
    ]);

    await retire(entityId, document.id, '2027-01-01');

    expect(await documents.listRetirements(entityId, document.id)).toEqual([
      {
        entityId,
        sourceId: document.id,
        retiredFrom: '2027-01-01',
        retiredBy: 'Operador',
        note: 'Nueva versión',
      },
    ]);
    expect(await documents.retiredAt({ entityId, asOf: '2026-12-31' })).toEqual([]);
    expect(await documents.catalogEntries({ entityId, asOf: '2027-01-01' })).toEqual([]);
    expect(await documents.retiredAt({ entityId, asOf: '2027-01-01' })).toEqual([
      { document: document.code, retiredFrom: '2027-01-01' },
    ]);
  });

  it('keeps the documents of two entities apart, even with the filter left out (CA4)', async () => {
    const { entityId: entityA, document } = await plantDocument();
    const entityB = newEntityId();

    expect(await documents.findDocument(entityB, document.code)).toBeNull();
    expect(await documents.listCodes(entityB)).toEqual([]);
    expect(await documents.listVersions(entityB, document.id)).toEqual([]);
    expect(await documents.catalogEntries({ entityId: entityB, asOf: '2030-01-01' })).toEqual([]);
    const unfiltered = await withEntityContext(db, entityB, (tx) =>
      tx.execute(
        sql`select (select count(*)::int from entity_documents) as documents,
                   (select count(*)::int from entity_document_versions) as versions,
                   (select count(*)::int from entity_document_chunks) as chunks,
                   (select count(*)::int from entity_document_chunk_embeddings) as embeddings`,
        'objects',
      ),
    );
    expect(unfiltered).toEqual([{ documents: 0, versions: 0, chunks: 0, embeddings: 0 }]);
    // The same code in another entity is another document.
    await plantDocument(entityB);
    expect(await documents.listCodes(entityA)).toEqual([document.code]);
  });

  describe('the entity document tables are append-only', () => {
    const tables = [
      'entity_documents',
      'entity_document_versions',
      'entity_document_retirements',
      'entity_document_chunks',
      'entity_document_chunk_embeddings',
    ];

    async function plantRetiredDocument() {
      const planted = await plantDocument();
      await retire(planted.entityId, planted.document.id, '2027-01-01');
      return planted;
    }

    it.each(tables)(
      'rejects UPDATE, DELETE and TRUNCATE of %s from app_runtime (42501)',
      async (table) => {
        const { entityId } = await plantRetiredDocument();
        for (const statement of [
          `update ${table} set created_at = now()`,
          `delete from ${table}`,
          `truncate ${table} cascade`,
        ]) {
          await expect(
            withEntityContext(db, entityId, (tx) => tx.execute(sql.raw(statement))),
          ).rejects.toMatchObject({ cause: { code: '42501' } });
        }
      },
    );

    it.each(tables)(
      'rejects UPDATE, DELETE and TRUNCATE of %s from the owner (2F003)',
      async (table) => {
        await plantRetiredDocument();
        for (const statement of [
          `update ${table} set created_at = now()`,
          `delete from ${table}`,
          `truncate ${table} cascade`,
        ]) {
          await expect(ownerQueryWithoutLockWaits(owner, statement)).rejects.toMatchObject({
            code: '2F003',
          });
        }
      },
    );
  });
});
