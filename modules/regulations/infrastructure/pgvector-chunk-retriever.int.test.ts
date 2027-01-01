import { createDatabase } from '@app/database/client';
import { newEntityId, ownerPool, runtimeDatabase } from '@app/database/testing';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, inject, it } from 'vitest';
import type { StoredChunk } from '../application/index.ts';
import {
  axis,
  between,
  guideSection,
  nearQuery,
  newChunk,
  newGuideSource,
  newGuideVersion,
  newSource,
  newVersion,
} from './corpus-test-data.ts';
import { createDrizzleCorpusRepository } from './drizzle-corpus-repository.ts';
import { createDrizzleEntityDocumentRepository } from './drizzle-entity-document-repository.ts';
import {
  newDocument,
  newDocumentAnnulment,
  newDocumentChunk,
  newDocumentRetirement,
  newDocumentVersion,
} from './entity-document-test-data.ts';
import { createPgvectorChunkRetriever, similarChunksQuery } from './pgvector-chunk-retriever.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();
const corpus = createDrizzleCorpusRepository(db);
const documents = createDrizzleEntityDocumentRepository(db);
const retriever = createPgvectorChunkRetriever(db);
// With few rows the planner prefers an exact scan; this connection forces the HNSW index (no seq
// scan, no sort), as a large corpus would, so the filtered top k depends on the iterative scan.
const indexOnly = new URL(inject('runtimeUrl'));
indexOnly.searchParams.set('options', '-c enable_seqscan=off -c enable_sort=off');
const forced = createDatabase(indexOnly.toString(), { maxConnections: 2 });
const indexRetriever = createPgvectorChunkRetriever(forced.db);

afterAll(async () => {
  await close();
  await forced.close();
  await owner.end();
});

const article = (
  n: string,
  extra: Partial<Extract<StoredChunk['locator'], { kind: 'article' }>> = {},
) => ({ kind: 'article', article: n, ...extra }) as const;

async function plantSource(
  ...versions: { effectiveFrom?: string; vectors: (number[] | null)[] }[]
) {
  const source = newSource();
  await corpus.saveSource(source);
  const ids: string[] = [];
  for (const [i, { effectiveFrom, vectors }] of versions.entries()) {
    const version = newVersion(source, String(i).repeat(64));
    await corpus.saveVersion(
      version,
      vectors.map((v, ordinal) => newChunk(version, ordinal, article(String(ordinal + 1)), v)),
      'gemini-embedding-2',
    );
    if (effectiveFrom) {
      await corpus.saveApproval({
        versionId: version.id,
        sourceId: source.id,
        effectiveFrom,
        approvedBy: 'Operador',
        note: 'Carga',
      });
    }
    ids.push(version.id);
  }
  return { source, versionIds: ids };
}

const query = axis(0);
const asOf = '2026-12-31';

describe('pgvector chunk retriever', () => {
  it('ranks by inner product, with the similarity, citation data and effective date', async () => {
    const { source, versionIds } = await plantSource({
      effectiveFrom: '2026-12-09',
      vectors: [axis(2), between(0, 1, 0.5), axis(0), null],
    });

    const results = await retriever.searchSimilar(query, {
      asOf,
      k: 5,
      documentCodes: [source.code],
    });

    expect(results.map((r) => r.locator)).toEqual([article('3'), article('2'), article('1')]);
    expect(results[1]?.similarity).toBeCloseTo(Math.cos(0.5), 5);
    expect(results[0]).toMatchObject({
      versionId: versionIds[0],
      documentCode: source.code,
      documentTitle: source.title,
      sourceUrl: source.url,
      effectiveFrom: '2026-12-09',
      body: 'Texto 2',
      similarity: expect.closeTo(1, 5) as unknown,
    });
    const [best] = await retriever.searchSimilar(axis(2), {
      asOf,
      k: 5,
      documentCodes: [source.code],
    });
    expect(best?.locator).toEqual(article('1'));
  });

  it('gives each item the text that opens its list, and no other', async () => {
    const source = newSource();
    await corpus.saveSource(source);
    const version = newVersion(source, 'a'.repeat(64));
    const written: [Partial<Parameters<typeof article>[1]> & { n: string }, string, boolean][] = [
      [{ n: '1' }, 'ARTÍCULO 1. Son funciones:', false],
      [{ n: '1', numeral: '1' }, '1. Las del jefe:', false],
      [{ n: '1', numeral: '1', literal: 'a' }, 'a) Velar', true],
      [{ n: '1', numeral: '2' }, '2. Las demás', true],
      [{ n: '1' }, 'Lo anterior no aplica al Congreso.', true],
      [{ n: '1', numeral: '3' }, '3. Otra', true],
      [{ n: '2' }, 'ARTÍCULO 2. Se implementan los siguientes aspectos.', true],
      [{ n: '2', literal: 'a' }, 'a) Objetivos', true],
      [{ n: '3', literal: 'a' }, 'a) Sin apertura', true],
      [{ n: '3', literal: 'b', compiledArticle: '9' }, 'b) De otro artículo', true],
    ];
    const chunks = written.map(([{ n, ...marks }, body, indexable], ordinal) => ({
      ...newChunk(version, ordinal, article(n, marks), indexable ? axis(0) : null),
      body,
    }));
    await corpus.saveVersion(version, chunks, 'gemini-embedding-2');
    await corpus.saveApproval({
      versionId: version.id,
      sourceId: source.id,
      effectiveFrom: '2026-12-09',
      approvedBy: 'Operador',
      note: 'Carga',
    });

    const found = await retriever.searchSimilar(query, {
      asOf,
      k: 20,
      documentCodes: [source.code],
    });

    expect(Object.fromEntries(found.map((r) => [r.body, r.leadIn]))).toEqual({
      'a) Velar': '1. Las del jefe:',
      '2. Las demás': 'ARTÍCULO 1. Son funciones:',
      'Lo anterior no aplica al Congreso.': undefined,
      '3. Otra': undefined,
      'ARTÍCULO 2. Se implementan los siguientes aspectos.': undefined,
      'a) Objetivos': 'ARTÍCULO 2. Se implementan los siguientes aspectos.',
      'a) Sin apertura': undefined,
      'b) De otro artículo': undefined,
    });
  });

  it('searches only the version effective on asOf: never candidates nor superseded ones', async () => {
    const { source, versionIds } = await plantSource(
      { effectiveFrom: '2026-12-09', vectors: [axis(0)] },
      { effectiveFrom: '2027-01-01', vectors: [axis(0)] },
      { vectors: [axis(0)] },
    );
    const versionOn = async (date: string) =>
      (
        await retriever.searchSimilar(query, { asOf: date, k: 5, documentCodes: [source.code] })
      ).map((r) => r.versionId);

    expect(await versionOn('2026-12-08')).toEqual([]);
    expect(await versionOn('2026-12-31')).toEqual([versionIds[0]]);
    expect(await versionOn('2027-01-01')).toEqual([versionIds[1]]);
  });

  it('keeps to the norms asked for and to the chunks a reference points to', async () => {
    const first = await plantSource({ effectiveFrom: '2026-12-09', vectors: [axis(0), axis(0)] });
    const second = await plantSource({ effectiveFrom: '2026-12-09', vectors: [axis(0)] });

    const both = await retriever.searchSimilar(query, {
      asOf,
      k: 10,
      documentCodes: [first.source.code, second.source.code],
    });
    const targeted = await retriever.searchSimilar(query, {
      asOf,
      k: 10,
      documentCodes: [first.source.code, second.source.code],
      targets: [{ document: first.source.code, article: '2' }],
    });

    expect(new Set(both.map((r) => r.documentCode))).toEqual(
      new Set([first.source.code, second.source.code]),
    );
    expect(targeted.map((r) => [r.documentCode, r.locator])).toEqual([
      [first.source.code, article('2')],
    ]);
    expect(await retriever.searchSimilar(query, { asOf, k: 5, documentCodes: [] })).toEqual([]);
  });

  it('mixes a guide with the norms, keeping to article and section targets, with the guide citation data', async () => {
    const law = await plantSource({ effectiveFrom: '2026-12-09', vectors: [axis(0), axis(0)] });
    const guide = newGuideSource();
    await corpus.saveSource(guide);
    const version = newGuideVersion(guide);
    const findings = 'Capítulo 5 › 5.2.4. Hallazgos';
    await corpus.saveVersion(
      version,
      [
        newChunk(version, 0, guideSection(findings, [98, 99]), between(0, 1, 0.2)),
        newChunk(version, 1, guideSection('Capítulo 5 › 5.2.1. Inicio', [88]), axis(0)),
      ],
      'gemini-embedding-2',
    );
    await corpus.saveApproval({
      versionId: version.id,
      sourceId: guide.id,
      effectiveFrom: '2026-07-01',
      approvedBy: 'Operador',
      note: 'Versión 5',
    });
    const codes = [law.source.code, guide.code];

    const all = await retriever.searchSimilar(query, { asOf, k: 10, documentCodes: codes });
    const targeted = await retriever.searchSimilar(query, {
      asOf,
      k: 10,
      documentCodes: codes,
      targets: [
        { document: law.source.code, article: '2' },
        { document: guide.code, section: findings },
      ],
    });
    const lawOnly = await retriever.searchSimilar(query, {
      asOf,
      k: 10,
      documentCodes: [law.source.code],
    });

    expect(all.map((r) => r.documentCode).sort()).toEqual(
      [law.source.code, law.source.code, guide.code, guide.code].sort(),
    );
    expect(targeted.map((r) => [r.documentCode, r.locator])).toEqual([
      [law.source.code, article('2')],
      [guide.code, guideSection(findings, [98, 99])],
    ]);
    expect(targeted[1]).toMatchObject({
      documentTitle: guide.title,
      sourceUrl: guide.url,
      officialVersion: '5',
      sourceFile: 'Guia_V5.pdf',
      effectiveFrom: '2026-07-01',
    });
    expect(all.find((r) => r.documentCode === law.source.code)).not.toHaveProperty(
      'officialVersion',
    );
    expect(lawOnly.every((r) => r.documentCode === law.source.code)).toBe(true);
  });

  it('has the HNSW index of S0-03 and uses it', async () => {
    const { rows } = await owner.query<{ indexdef: string }>(
      `select indexdef from pg_indexes where indexname = 'corpus_chunk_embeddings_hnsw_idx'`,
    );
    expect(rows[0]?.indexdef).toMatch(
      /USING hnsw \(embedding vector_ip_ops\) WITH \(m='24', ef_construction='200'\)/,
    );

    const plan = await db.transaction(async (tx) => {
      await tx.execute(sql`set local enable_seqscan = off`);
      return tx.execute<{ 'QUERY PLAN': string }>(
        sql`explain ${similarChunksQuery(query, { asOf, k: 5 })}`,
        'objects',
      );
    });
    expect(plan.map((r) => r['QUERY PLAN']).join('\n')).toContain(
      'corpus_chunk_embeddings_hnsw_idx',
    );
  });

  it('finds the exact top k under many non-effective versions closer to the query (relaxed_order)', async () => {
    const crowd = (version: number) =>
      Array.from({ length: 40 }, (_, i) => nearQuery(0.1 + 0.001 * i, version * 40 + i + 1));
    const { source } = await plantSource(
      ...Array.from({ length: 15 }, (_, version) => ({ vectors: crowd(version) })),
      {
        effectiveFrom: '2026-12-09',
        vectors: [0.6, 0.7, 0.8, 0.9, 1.0, 1.1].map((a, i) => nearQuery(a, 10_000 + i)),
      },
    );

    const results = await indexRetriever.searchSimilar(query, {
      asOf,
      k: 5,
      documentCodes: [source.code],
    });

    expect(results.map((r) => r.locator)).toEqual(['1', '2', '3', '4', '5'].map((n) => article(n)));
  });

  describe('with the documents of an entity', () => {
    async function plantDocument(
      entityId: string,
      vectors: (number[] | null)[],
      effectiveFrom = '2024-09-09',
    ) {
      const document = newDocument(entityId);
      const version = newDocumentVersion(document, { effectiveFrom });
      await documents.saveVersion(
        document,
        version,
        vectors.map((v, ordinal) =>
          newDocumentChunk(version, ordinal, `${String(ordinal + 1)}. SECCIÓN`, v),
        ),
        'gemini-embedding-2',
      );
      return { document, version };
    }
    const section = (n: number) => `${String(n)}. SECCIÓN`;

    it('mixes national norms and the entity documents by similarity, each with its citation data', async () => {
      const entityId = newEntityId();
      const { source } = await plantSource({
        effectiveFrom: '2026-12-09',
        vectors: [between(0, 1, 0.4)],
      });
      const { document, version } = await plantDocument(entityId, [axis(0), between(0, 1, 0.8)]);

      const results = await retriever.searchSimilar(query, {
        asOf,
        k: 5,
        documentCodes: [source.code],
        entity: { entityId },
      });

      expect(results.map((r) => r.documentCode)).toEqual([
        document.code,
        source.code,
        document.code,
      ]);
      expect(results[0]).toMatchObject({
        versionId: version.id,
        documentTitle: document.title,
        officialVersion: '09',
        sourceFile: version.sourceFile,
        effectiveFrom: '2024-09-09',
        locator: { kind: 'document_section', path: section(1), pages: [1] },
      });
      expect(results[0]?.sourceUrl).toBeUndefined();
      expect(results[1]).toMatchObject({ sourceUrl: source.url });
      expect(results[1]?.officialVersion).toBeUndefined();
    });

    it('leaves the entity documents out without an entity, and keeps to the codes and sections asked for', async () => {
      const entityId = newEntityId();
      const first = await plantDocument(entityId, [axis(0), axis(0)]);
      const second = await plantDocument(entityId, [axis(0)]);
      const entityCodes = async (
        entity: { entityId: string; documentCodes?: string[] },
        targets?: { document: string; section: string }[],
      ) =>
        (
          await retriever.searchSimilar(query, {
            asOf,
            k: 10,
            documentCodes: [],
            entity,
            ...(targets ? { targets } : {}),
          })
        ).map((r) => [r.documentCode, r.locator.kind === 'document_section' ? r.locator.path : '']);

      expect(await retriever.searchSimilar(query, { asOf, k: 10, documentCodes: [] })).toEqual([]);
      expect(new Set((await entityCodes({ entityId })).map(([code]) => code))).toEqual(
        new Set([first.document.code, second.document.code]),
      );
      expect(await entityCodes({ entityId, documentCodes: [second.document.code] })).toEqual([
        [second.document.code, section(1)],
      ]);
      expect(
        await entityCodes({ entityId }, [{ document: first.document.code, section: section(2) }]),
      ).toEqual([[first.document.code, section(2)]]);
    });

    it('never returns another entity documents, even when closer under the HNSW index (CA4, relaxed_order)', async () => {
      const entityA = newEntityId();
      const entityB = newEntityId();
      await plantDocument(
        entityA,
        Array.from({ length: 300 }, (_, i) => nearQuery(0.05 + 0.0001 * i, 20_000 + i)),
      );
      const own = await plantDocument(
        entityB,
        [0.6, 0.7, 0.8].map((a, i) => nearQuery(a, 30_000 + i)),
      );

      const results = await indexRetriever.searchSimilar(query, {
        asOf,
        k: 3,
        documentCodes: [],
        entity: { entityId: entityB },
      });

      expect(results.map((r) => [r.documentCode, r.locator])).toEqual(
        [1, 2, 3].map((n) => [
          own.document.code,
          expect.objectContaining({ path: section(n) }) as unknown,
        ]),
      );
    });

    it('drops a retired norm or document from its retirement date on (CA6)', async () => {
      const entityId = newEntityId();
      const { source } = await plantSource({ effectiveFrom: '2026-12-09', vectors: [axis(0)] });
      const { document } = await plantDocument(entityId, [axis(0)]);
      await corpus.saveRetirement({
        sourceId: source.id,
        retiredFrom: '2027-01-01',
        retiredBy: 'Operador',
        note: 'Derogada',
      });
      const retirement = newDocumentRetirement(document, '2027-02-01');
      await documents.saveRetirement(document, retirement);
      const codesOn = async (date: string) =>
        (
          await retriever.searchSimilar(query, {
            asOf: date,
            k: 5,
            documentCodes: [source.code],
            entity: { entityId },
          })
        ).map((r) => r.documentCode);

      expect(new Set(await codesOn('2026-12-31'))).toEqual(new Set([source.code, document.code]));
      expect(await codesOn('2027-01-01')).toEqual([document.code]);
      expect(await codesOn('2027-02-01')).toEqual([]);
      await documents.saveAnnulment(
        document,
        newDocumentAnnulment(document, { type: 'retirement', id: retirement.id }),
      );
      expect(await codesOn('2027-02-01')).toEqual([document.code]);
    });

    it('has its own HNSW index of S0-03', async () => {
      const { rows } = await owner.query<{ indexdef: string }>(
        `select indexdef from pg_indexes where indexname = 'entity_document_chunk_embeddings_hnsw_idx'`,
      );
      expect(rows[0]?.indexdef).toMatch(
        /USING hnsw \(embedding vector_ip_ops\) WITH \(m='24', ef_construction='200'\)/,
      );
    });
  });
});
