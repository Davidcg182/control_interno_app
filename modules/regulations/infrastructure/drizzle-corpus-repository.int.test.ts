import { ownerPool, ownerQueryWithoutLockWaits, runtimeDatabase } from '@app/database/testing';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { createDrizzleCorpusRepository } from './drizzle-corpus-repository.ts';
import {
  axis,
  guideSection,
  newChunk,
  newGuideSource,
  newGuideVersion,
  newSource,
  newVersion,
} from './corpus-test-data.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();
const corpus = createDrizzleCorpusRepository(db);

afterAll(async () => {
  await close();
  await owner.end();
});

const countsOf = async (versionId: string) => {
  const { rows } = await owner.query<{ versions: number; chunks: number; embeddings: number }>(
    `select (select count(*)::int from corpus_versions where id = $1) as versions,
            (select count(*)::int from corpus_chunks where version_id = $1) as chunks,
            (select count(*)::int from corpus_chunk_embeddings e join corpus_chunks c on c.id = e.chunk_id
              where c.version_id = $1) as embeddings`,
    [versionId],
  );
  return rows[0];
};

async function plantVersion() {
  const source = newSource();
  await corpus.saveSource(source);
  const version = newVersion(source);
  const chunks = [
    newChunk(version, 0, { kind: 'section', section: 'preamble' }, null),
    newChunk(version, 1, { kind: 'article', article: '12' }, axis(0)),
    newChunk(version, 2, { kind: 'article', article: '12', literal: 'e' }, axis(1)),
    newChunk(version, 3, { kind: 'article', article: '2.2.21.4.9', numeral: '3' }, axis(2)),
    newChunk(
      version,
      4,
      { kind: 'article', article: '4', compiledArticle: '2.2.21.1.6', compiledIn: 'DEC-1083-2015' },
      null,
    ),
  ];
  await corpus.saveVersion(version, chunks, 'gemini-embedding-2');
  return { source, version, chunks };
}

const approve = (versionId: string, sourceId: string, effectiveFrom: string) =>
  corpus.saveApproval({
    versionId,
    sourceId,
    effectiveFrom,
    approvedBy: 'Operador',
    note: 'Carga',
  });

describe('Drizzle corpus repository', () => {
  it('saves and reads a source with its scope and the decree it compiles into', async () => {
    const target = newSource({ kind: 'decree', code: `DEC-${String(Date.now() % 100000)}-2015` });
    const source = newSource({
      kind: 'decree',
      code: `DEC-${String((Date.now() + 1) % 100000)}-2017`,
      articlePrefixes: ['2.2.21.'],
      compilesInto: target.code,
    });
    await corpus.saveSource(target);
    await corpus.saveSource(source);

    expect(await corpus.findSource(source.code)).toEqual(source);
    expect(await corpus.findSource('LEY-1-1900')).toBeNull();
    expect((await corpus.listSources()).map((s) => s.code)).toEqual(
      expect.arrayContaining([target.code, source.code]),
    );
  });

  it('saves a version with its chunks and vectors, and finds it by content', async () => {
    const { source, version, chunks } = await plantVersion();

    expect(await countsOf(version.id)).toEqual({ versions: 1, chunks: 5, embeddings: 3 });
    expect(await corpus.findVersion(version.id)).toEqual(version);
    expect(await corpus.findVersionByContent(source.id, version.contentSha256)).toEqual(version);
    expect(await corpus.findVersionByContent(source.id, 'd'.repeat(64))).toBeNull();
    const { rows } = await owner.query<{ model: string; dims: number }>(
      `select model, vector_dims(embedding) as dims from corpus_chunk_embeddings where chunk_id = $1`,
      [chunks[1]?.id],
    );
    expect(rows).toEqual([{ model: 'gemini-embedding-2', dims: 768 }]);
  });

  it('saves all or nothing: a failure midway leaves no row of the version', async () => {
    const source = newSource();
    await corpus.saveSource(source);
    const version = newVersion(source);
    const good = newChunk(version, 0, { kind: 'article', article: '1' }, axis(0));
    const wrongSize = newChunk(version, 1, { kind: 'article', article: '2' }, [1, 0, 0]);

    await expect(
      corpus.saveVersion(version, [good, wrongSize], 'gemini-embedding-2'),
    ).rejects.toThrow();

    expect(await countsOf(version.id)).toEqual({ versions: 0, chunks: 0, embeddings: 0 });
  });

  it('rejects a second version with the same text of a source', async () => {
    const { source, version } = await plantVersion();

    await expect(
      corpus.saveVersion({ ...newVersion(source), contentSha256: version.contentSha256 }, [], 'm'),
    ).rejects.toMatchObject({
      cause: { constraint: 'corpus_versions_source_content_unique' },
    });
  });

  it('lists candidates with their counts until approved, and the approvals of a source', async () => {
    const { source, version } = await plantVersion();

    expect(await corpus.listCandidates()).toContainEqual({
      versionId: version.id,
      sourceCode: source.code,
      sourceTitle: source.title,
      contentSha256: version.contentSha256,
      retrievedAt: version.retrievedAt,
      publisherUpdatedOn: '2024-09-30',
      articleCount: 1,
      chunkCount: 5,
      indexableCount: 3,
    });

    await approve(version.id, source.id, '2026-12-09');

    expect((await corpus.listCandidates()).map((c) => c.versionId)).not.toContain(version.id);
    expect(await corpus.listApprovals(source.id)).toEqual([
      {
        versionId: version.id,
        sourceId: source.id,
        effectiveFrom: '2026-12-09',
        approvedBy: 'Operador',
        note: 'Carga',
      },
    ]);
  });

  it('keeps one approval per version and one per source and date', async () => {
    const { source, version } = await plantVersion();
    await approve(version.id, source.id, '2026-12-09');
    const second = newVersion(source, 'e'.repeat(64));
    await corpus.saveVersion(second, [], 'm');

    await expect(approve(version.id, source.id, '2027-01-01')).rejects.toMatchObject({
      cause: { code: '23505' },
    });
    await expect(approve(second.id, source.id, '2026-12-09')).rejects.toMatchObject({
      cause: { constraint: 'corpus_version_approvals_source_effective_unique' },
    });
  });

  // Tests share the database: each one reads only the entries of the source it planted.
  const catalogOf = async (code: string, asOf: string) =>
    (await corpus.catalogEntries({ asOf })).filter((e) => e.document === code);

  it('reads the reference catalog of the versions effective on a date', async () => {
    const { source, version } = await plantVersion();
    const other = await plantVersion();

    expect(await catalogOf(source.code, '2026-12-31')).toEqual([]);

    await approve(version.id, source.id, '2026-12-09');
    await approve(other.version.id, other.source.id, '2026-12-09');

    expect(await catalogOf(source.code, '2026-12-08')).toEqual([]);
    expect(await catalogOf(other.source.code, '2026-12-09')).toHaveLength(4);
    expect(await catalogOf(source.code, '2026-12-09')).toEqual([
      { document: source.code, article: '12', indexable: true },
      { document: source.code, article: '12', literal: 'e', indexable: true },
      { document: source.code, article: '2.2.21.4.9', numeral: '3', indexable: true },
      {
        document: source.code,
        article: '4',
        compiledArticle: '2.2.21.1.6',
        compiledIn: 'DEC-1083-2015',
        indexable: false,
      },
    ]);
  });

  it('records retirements: from their date a source is retired, out of the catalog and the list (CA6)', async () => {
    const { source, version } = await plantVersion();
    await approve(version.id, source.id, '2026-12-09');
    const retirement = {
      sourceId: source.id,
      retiredFrom: '2027-01-01',
      retiredBy: 'Operador',
      note: 'Derogada',
    };

    await corpus.saveRetirement(retirement);

    const effectiveCodes = async (asOf: string) =>
      (await corpus.listEffectiveSources({ asOf })).map((s) => s.code);
    expect(await corpus.listRetirements(source.id)).toEqual([retirement]);
    expect(await catalogOf(source.code, '2026-12-31')).toHaveLength(4);
    expect(await catalogOf(source.code, '2027-01-01')).toEqual([]);
    expect(await effectiveCodes('2026-12-31')).toContain(source.code);
    expect(await effectiveCodes('2027-01-01')).not.toContain(source.code);
    expect(await corpus.retiredAt({ asOf: '2026-12-31' })).not.toContainEqual(
      expect.objectContaining({ document: source.code }),
    );
    expect(await corpus.retiredAt({ asOf: '2027-01-01' })).toContainEqual({
      document: source.code,
      retiredFrom: '2027-01-01',
    });
  });

  it('makes a source effective again with an approval after its retirement', async () => {
    const { source, version } = await plantVersion();
    await approve(version.id, source.id, '2026-12-09');
    await corpus.saveRetirement({
      sourceId: source.id,
      retiredFrom: '2027-01-01',
      retiredBy: 'Operador',
      note: 'Derogada',
    });
    const second = newVersion(source, 'f'.repeat(64));
    await corpus.saveVersion(
      second,
      [newChunk(second, 0, { kind: 'article', article: '1' }, axis(0))],
      'm',
    );
    await approve(second.id, source.id, '2027-06-01');

    expect(await catalogOf(source.code, '2027-03-01')).toEqual([]);
    expect(await catalogOf(source.code, '2027-06-01')).toEqual([
      { document: source.code, article: '1', indexable: true },
    ]);
  });

  it('saves a guide version read from its file, finds the latest one and lists its sections in the catalog', async () => {
    const source = newGuideSource();
    await corpus.saveSource(source);
    const version = newGuideVersion(source);
    const findings = 'Capítulo 5 › 5.2. Fase 3 › 5.2.4. Hallazgos';
    await corpus.saveVersion(
      version,
      [
        newChunk(version, 0, guideSection('Portada y contenido', [1, 2]), null),
        newChunk(version, 1, guideSection(findings, [98, 99]), axis(0)),
        newChunk(version, 2, guideSection(`${findings} › Tabla 24. Símbolos`, [97]), axis(1)),
      ],
      'gemini-embedding-2',
    );

    expect(await corpus.findSource(source.code)).toEqual(source);
    expect(await corpus.findVersion(version.id)).toEqual(version);
    expect(await corpus.findLatestVersion(source.id)).toEqual(version);
    expect(await corpus.listCandidates()).toContainEqual(
      expect.objectContaining({
        versionId: version.id,
        officialVersion: '5',
        sourceFile: 'Guia_V5.pdf',
        pageCount: 114,
        articleCount: 0,
        chunkCount: 3,
        indexableCount: 2,
      }),
    );
    const second = newGuideVersion(source, 'h'.repeat(64));
    await corpus.saveVersion(second, [], 'gemini-embedding-2');
    expect((await corpus.findLatestVersion(source.id))?.id).toBe(second.id);

    await approve(version.id, source.id, '2026-07-01');

    expect(await catalogOf(source.code, '2026-07-01')).toEqual([
      { document: source.code, section: 'Portada y contenido', indexable: false, national: true },
      { document: source.code, section: findings, indexable: true, national: true },
      {
        document: source.code,
        section: `${findings} › Tabla 24. Símbolos`,
        indexable: true,
        national: true,
      },
    ]);
    expect(await corpus.findLatestVersion(newSource().id)).toBeNull();
  });

  describe('the corpus tables are append-only (CA6)', () => {
    const tables = [
      'corpus_sources',
      'corpus_versions',
      'corpus_version_approvals',
      'corpus_source_retirements',
      'corpus_chunks',
      'corpus_chunk_embeddings',
    ];

    const statements = (table: string) => [
      `update ${table} set created_at = created_at`,
      `delete from ${table}`,
      `truncate ${table} cascade`,
    ];

    async function plantApprovedVersion() {
      const { source, version } = await plantVersion();
      await approve(version.id, source.id, '2026-12-09');
      await corpus.saveRetirement({
        sourceId: source.id,
        retiredFrom: '2027-01-01',
        retiredBy: 'Operador',
        note: 'Derogada',
      });
    }

    it.each(tables)(
      'rejects UPDATE, DELETE and TRUNCATE on %s from app_runtime (42501)',
      async (table) => {
        await plantApprovedVersion();
        for (const statement of statements(table)) {
          await expect(db.execute(sql.raw(statement))).rejects.toMatchObject({
            cause: { code: '42501' },
          });
        }
      },
    );

    it.each(tables)(
      'rejects UPDATE, DELETE and TRUNCATE on %s from the owner (2F003)',
      async (table) => {
        await plantApprovedVersion();
        for (const statement of statements(table)) {
          await expect(ownerQueryWithoutLockWaits(owner, statement)).rejects.toMatchObject({
            code: '2F003',
            message: expect.stringMatching(/^corpus_[a-z_]+ is append-only$/) as unknown,
          });
        }
      },
    );
  });
});
