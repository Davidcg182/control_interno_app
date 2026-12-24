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
import {
  newDocument,
  newDocumentAnnulment,
  newDocumentChunk,
  newDocumentRetirement,
  newDocumentVersion,
} from './entity-document-test-data.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();
const documents = createDrizzleEntityDocumentRepository(db);

afterAll(async () => {
  await close();
  await owner.end();
});

const model = 'gemini-embedding-2';
const sha = (letter: string) => letter.repeat(64);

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
  expect(await documents.saveVersion(document, version, chunks, model)).toBe(true);
  return { entityId, document, version, chunks };
}

describe('Drizzle entity document repository', () => {
  it('finds the vectors the entity already has, in order, also those of an annulled version', async () => {
    const { entityId, document, version, chunks } = await plantDocument();
    const [preamble, objective, closing] = chunks;
    if (!preamble || !objective || !closing) throw new Error('chunks');
    await documents.saveAnnulment(
      document,
      newDocumentAnnulment(document, { type: 'version', id: version.id }),
    );

    expect(
      await documents.findEmbeddings(entityId, model, [
        closing,
        { heading: objective.heading, body: 'Texto nuevo' },
        { heading: 'Otro título', body: objective.body },
        preamble,
        objective,
      ]),
    ).toEqual([axis(1), null, null, null, axis(0)]);
    expect(await documents.findEmbeddings(entityId, 'otro-modelo', [objective])).toEqual([null]);
    expect(await documents.findEmbeddings(newEntityId(), model, [objective])).toEqual([null]);
    expect(await documents.findEmbeddings(entityId, model, [])).toEqual([]);
  });

  it('saves the document with its first version, chunks and vectors, and reads them back', async () => {
    const { entityId, document, version, chunks } = await plantDocument();

    expect(await countsOf(version.id)).toEqual({ versions: 1, chunks: 3, embeddings: 2 });
    const history = {
      document,
      versions: [{ ...version, sectionCount: 2 }],
      retirements: [],
      annulments: [],
    };
    expect(await documents.findHistory(entityId, document.code)).toEqual(history);
    expect(await documents.findHistory(entityId, 'PR-XX-99')).toBeNull();
    expect(await documents.list(entityId)).toEqual([history]);
    expect(await documents.listCodes(entityId)).toEqual([document.code]);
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

    await documents.saveVersion(document, second, [], model);

    const history = await documents.findHistory(entityId, document.code);
    expect(history?.versions.map((v) => v.id)).toEqual([expect.any(String), second.id]);
  });

  it('saves all or nothing: a failure midway leaves neither the document nor the version', async () => {
    const entityId = newEntityId();
    const document = newDocument(entityId);
    const version = newDocumentVersion(document);
    const wrongSize = newDocumentChunk(version, 0, '1. OBJETIVO', [1, 0, 0]);

    await expect(documents.saveVersion(document, version, [wrongSize], model)).rejects.toThrow();

    expect(await countsOf(version.id)).toEqual({ versions: 0, chunks: 0, embeddings: 0 });
    expect(await documents.findHistory(entityId, document.code)).toBeNull();
  });

  it('refuses the text that already governs, and takes it back once retired (CA9)', async () => {
    const { document, version } = await plantDocument();
    const sameText = (effectiveFrom: string) =>
      documents.saveVersion(document, newDocumentVersion(document, { effectiveFrom }), [], model);

    expect(await sameText('2025-01-01')).toBe(false);
    await documents.saveRetirement(document, newDocumentRetirement(document, '2025-06-01'));
    expect(await sameText('2025-06-01')).toBe(false);
    expect(await sameText('2025-07-01')).toBe(true);
    const history = await documents.findHistory(document.entityId, document.code);
    expect(history?.versions.map((v) => v.contentSha256)).toEqual([
      version.contentSha256,
      version.contentSha256,
    ]);
  });

  it('goes back to the previous version after an annulment, and takes its date again (CA9)', async () => {
    const { entityId, document, version } = await plantDocument();
    const next = (id: string) =>
      newDocumentVersion(document, { effectiveFrom: '2025-01-01', contentSha256: sha(id) });
    const wrong = next('w');
    const chunk = newDocumentChunk(wrong, 1, '1. ERRADO', axis(0));
    await documents.saveVersion(document, wrong, [chunk], model);
    const annulment = newDocumentAnnulment(document, { type: 'version', id: wrong.id });

    expect(
      await documents.saveAnnulment(
        document,
        newDocumentAnnulment(document, { type: 'version', id: version.id }),
      ),
    ).toBe(false);
    expect(await documents.saveAnnulment(document, annulment)).toBe(true);
    expect(await documents.saveAnnulment(document, annulment)).toBe(false);

    const history = await documents.findHistory(entityId, document.code);
    expect(history?.annulments).toEqual([annulment]);
    const sections = async () =>
      (await documents.catalogEntries({ entityId, asOf: '2025-01-01' })).map((e) => e.section);
    expect(await sections()).toContain('1. OBJETIVO');
    expect(await sections()).not.toContain('1. ERRADO');
    expect(await documents.saveVersion(document, next('r'), [], model)).toBe(true);
  });

  it('is effective again after annulling its retirement, which can be repeated (CA9)', async () => {
    const { entityId, document } = await plantDocument();
    const retirement = newDocumentRetirement(document, '2027-01-01');
    await documents.saveRetirement(document, retirement);
    expect(
      await documents.saveRetirement(document, newDocumentRetirement(document, '2028-01-01')),
    ).toBe(false);

    await documents.saveAnnulment(
      document,
      newDocumentAnnulment(document, { type: 'retirement', id: retirement.id }),
    );

    expect(await documents.retiredAt({ entityId, asOf: '2027-01-01' })).toEqual([]);
    expect(await documents.catalogEntries({ entityId, asOf: '2027-01-01' })).toHaveLength(3);
    expect(
      await documents.saveRetirement(document, newDocumentRetirement(document, '2027-01-01')),
    ).toBe(true);
  });

  it('lets a retirement govern although the only later version is annulled', async () => {
    const { entityId, document } = await plantDocument();
    await documents.saveRetirement(document, newDocumentRetirement(document, '2025-01-01'));
    const back = newDocumentVersion(document, { effectiveFrom: '2025-02-01' });
    await documents.saveVersion(document, back, [], model);
    await documents.saveAnnulment(
      document,
      newDocumentAnnulment(document, { type: 'version', id: back.id }),
    );

    expect(await documents.retiredAt({ entityId, asOf: '2025-03-01' })).toEqual([
      { document: document.code, retiredFrom: '2025-01-01' },
    ]);
  });

  it('stores only one of two decisions taken at once (CA11)', async () => {
    const { document } = await plantDocument();
    const next = newDocumentVersion(document, {
      effectiveFrom: '2025-01-01',
      contentSha256: sha('n'),
    });

    const registeredOrRetired = await Promise.all([
      documents.saveVersion(document, next, [], model),
      documents.saveRetirement(document, newDocumentRetirement(document, '2025-01-01')),
    ]);
    expect(registeredOrRetired.sort()).toEqual([false, true]);

    const { document: other, version } = await plantDocument();
    const [annulled, registered] = await Promise.all([
      documents.saveAnnulment(
        other,
        newDocumentAnnulment(other, { type: 'version', id: version.id }),
      ),
      documents.saveVersion(
        other,
        newDocumentVersion(other, { effectiveFrom: '2025-01-01', contentSha256: sha('n') }),
        [],
        model,
      ),
    ]);
    // Whoever came first: annulling a version that is no longer the last is refused.
    const history = await documents.findHistory(other.entityId, other.code);
    expect(registered).toBe(true);
    expect(history?.annulments).toHaveLength(annulled ? 1 : 0);
  });

  it('refuses a new document whose code another decision created first (CA11)', async () => {
    const { entityId, document } = await plantDocument();
    const twin = newDocument(entityId, { code: document.code });

    expect(
      await documents.saveVersion(
        twin,
        newDocumentVersion(twin, { effectiveFrom: '2030-01-01', contentSha256: sha('t') }),
        [],
        model,
      ),
    ).toBe(false);
  });

  it('does not annul a document of another entity, even by its id (CA3)', async () => {
    const { document, version } = await plantDocument();
    const intruder = { ...document, entityId: newEntityId() };

    expect(
      await documents.saveAnnulment(
        intruder,
        newDocumentAnnulment(intruder, { type: 'version', id: version.id }),
      ),
    ).toBe(false);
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

    const retirement = newDocumentRetirement(document, '2027-01-01');
    expect(await documents.saveRetirement(document, retirement)).toBe(true);

    expect((await documents.findHistory(entityId, document.code))?.retirements).toEqual([
      retirement,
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
    const retirement = newDocumentRetirement(document, '2030-01-01');
    await documents.saveRetirement(document, retirement);
    await documents.saveAnnulment(
      document,
      newDocumentAnnulment(document, { type: 'retirement', id: retirement.id }),
    );

    expect(await documents.findHistory(entityB, document.code)).toBeNull();
    expect(await documents.list(entityB)).toEqual([]);
    expect(await documents.listCodes(entityB)).toEqual([]);
    expect(await documents.catalogEntries({ entityId: entityB, asOf: '2030-01-01' })).toEqual([]);
    const unfiltered = await withEntityContext(db, entityB, (tx) =>
      tx.execute(
        sql`select (select count(*)::int from entity_documents) as documents,
                   (select count(*)::int from entity_document_versions) as versions,
                   (select count(*)::int from entity_document_chunks) as chunks,
                   (select count(*)::int from entity_document_annulments) as annulments,
                   (select count(*)::int from entity_document_chunk_embeddings) as embeddings`,
        'objects',
      ),
    );
    expect(unfiltered).toEqual([
      { documents: 0, versions: 0, chunks: 0, annulments: 0, embeddings: 0 },
    ]);
    // The same code in another entity is another document.
    await plantDocument(entityB);
    expect(await documents.listCodes(entityA)).toEqual([document.code]);
  });

  describe('the entity document tables are append-only', () => {
    const tables = [
      'entity_documents',
      'entity_document_versions',
      'entity_document_retirements',
      'entity_document_annulments',
      'entity_document_chunks',
      'entity_document_chunk_embeddings',
    ];

    async function plantRetiredDocument() {
      const planted = await plantDocument();
      const retirement = newDocumentRetirement(planted.document, '2027-01-01');
      await documents.saveRetirement(planted.document, retirement);
      await documents.saveAnnulment(
        planted.document,
        newDocumentAnnulment(planted.document, { type: 'retirement', id: retirement.id }),
      );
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
