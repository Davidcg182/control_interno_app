import { createDatabase } from '@app/database/client';
import { ownerPool, runtimeDatabase } from '@app/database/testing';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, inject, it } from 'vitest';
import type { StoredChunk } from '../application/index.ts';
import { axis, between, nearQuery, newChunk, newSource, newVersion } from './corpus-test-data.ts';
import { createDrizzleCorpusRepository } from './drizzle-corpus-repository.ts';
import { createPgvectorChunkRetriever, similarChunksQuery } from './pgvector-chunk-retriever.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();
const corpus = createDrizzleCorpusRepository(db);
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
});
