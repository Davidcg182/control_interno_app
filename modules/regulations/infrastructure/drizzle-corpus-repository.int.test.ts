import { ownerPool, ownerQueryWithoutLockWaits, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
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

const dismissalOf = (versionId: string, sourceId: string) => ({
  versionId,
  sourceId,
  dismissedBy: 'Operador',
  dismissedByUserId: newId(),
  note: 'Versión mal escrita',
});

describe('Drizzle corpus repository', () => {
  it('saves and reads a source with its scope and the decree it compiles into', async () => {
    const target = newSource({ kind: 'decree', code: `DEC-${String(Date.now() % 100000)}-2015` });
    const source = newSource({
      kind: 'decree',
      code: `DEC-${String((Date.now() + 1) % 100000)}-2017`,
      articlePrefixes: ['2.2.21'],
      compilesInto: target.code,
    });
    await corpus.saveSource(target);
    await corpus.saveSource(source);

    expect(await corpus.saveSource({ ...source, id: newId(), title: 'Otro' })).toBe(false);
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
    expect(await corpus.findVersionByContent(source.id, version.contentSha256, [])).toEqual(
      version,
    );
    expect(await corpus.findVersionByContent(source.id, 'd'.repeat(64), [])).toBeNull();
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

  it('refuses a second version with the same text of a source, also when both arrive together', async () => {
    const { source, version } = await plantVersion();

    expect(await corpus.saveVersion(newVersion(source, version.contentSha256), [], 'm')).toBe(
      false,
    );
    for (const digit of '0123456789') {
      const text = digit.repeat(64);
      const saved = await Promise.all(
        Array.from({ length: 4 }, () => corpus.saveVersion(newVersion(source, text), [], 'm')),
      );
      expect(saved.filter(Boolean)).toHaveLength(1);
    }
  });

  it('reads the chunks of a version in the order of its text', async () => {
    const { version, chunks } = await plantVersion();

    expect(await corpus.listChunks(version.id)).toEqual(
      chunks.map(({ locator, body }) => ({ locator, body })),
    );
  });

  it('dismisses a candidate: it leaves every lookup and its text can be saved again (CA8)', async () => {
    const { source, version } = await plantVersion();
    const dismissal = dismissalOf(version.id, source.id);

    expect(await corpus.saveDismissal(dismissal)).toBe(true);
    expect(await corpus.saveDismissal(dismissal)).toBe(false);

    expect(await corpus.findDismissal(version.id)).toEqual(dismissal);
    expect(await corpus.findVersionByContent(source.id, version.contentSha256, [])).toBeNull();
    expect(await corpus.findLatestVersion(source.id)).toBeNull();
    expect((await corpus.listCandidates()).map((c) => c.versionId)).not.toContain(version.id);
    expect(await corpus.findVersion(version.id)).toEqual(version);

    const again = newVersion(source, version.contentSha256);
    expect(await corpus.saveVersion(again, [], 'm')).toBe(true);
    expect((await corpus.findVersionByContent(source.id, version.contentSha256, []))?.id).toBe(
      again.id,
    );
  });

  it('lets only one of an approval and a dismissal win when they arrive together (CA7)', async () => {
    for (let round = 0; round < 10; round++) {
      const { source, version } = await plantVersion();

      const [approved, dismissed] = await Promise.all([
        approve(version.id, source.id, '2026-12-09'),
        corpus.saveDismissal(dismissalOf(version.id, source.id)),
      ]);

      expect([approved, dismissed].filter(Boolean)).toHaveLength(1);
      expect(await corpus.listApprovals(source.id)).toHaveLength(approved ? 1 : 0);
      expect((await corpus.findDismissal(version.id)) !== null).toBe(dismissed);
    }
  });

  it('never stores an event dated before another one of the source that arrived together', async () => {
    const { source, version } = await plantVersion();
    await approve(version.id, source.id, '2026-12-09');
    const retire = (retiredFrom: string) =>
      corpus.saveRetirement({
        sourceId: source.id,
        retiredFrom,
        retiredBy: 'Operador',
        note: 'Derogada',
      });

    expect(await retire('2026-12-09')).toBe(false);
    const retired = await Promise.all([retire('2027-01-01'), retire('2027-02-01')]);
    expect(retired.filter(Boolean)).toHaveLength(1);
    const second = newVersion(source, 'e'.repeat(64));
    await corpus.saveVersion(second, [], 'm');
    expect(await approve(second.id, source.id, '2027-01-01')).toBe(false);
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

    const approvedByUserId = newId();
    await corpus.saveApproval({
      versionId: version.id,
      sourceId: source.id,
      effectiveFrom: '2026-12-09',
      approvedBy: 'Operador',
      approvedByUserId,
      note: 'Carga',
    });

    expect((await corpus.listCandidates()).map((c) => c.versionId)).not.toContain(version.id);
    expect(await corpus.listApprovals(source.id)).toEqual([
      {
        versionId: version.id,
        sourceId: source.id,
        effectiveFrom: '2026-12-09',
        approvedBy: 'Operador',
        approvedByUserId,
        note: 'Carga',
      },
    ]);
  });

  it('keeps one approval per version and one per source and date', async () => {
    const { source, version } = await plantVersion();
    await approve(version.id, source.id, '2026-12-09');
    const second = newVersion(source, 'e'.repeat(64));
    await corpus.saveVersion(second, [], 'm');

    expect(await approve(version.id, source.id, '2027-01-01')).toBe(false);
    expect(await approve(second.id, source.id, '2026-12-09')).toBe(false);
    expect(await corpus.listApprovals(source.id)).toHaveLength(1);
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

  describe('the scope belongs to each version', () => {
    const text = 'a'.repeat(64);

    async function plantScoped(...scopes: string[][]) {
      const source = newSource({ articlePrefixes: scopes[0] ?? [] });
      await corpus.saveSource(source);
      const versions = scopes.map((articlePrefixes) => ({
        ...newVersion(source, text),
        articlePrefixes,
      }));
      return { source, versions };
    }

    it('is the one of the source, without final dot, when the version has none (F0-10 rows)', async () => {
      const [sourceId, versionId] = [newId(), newId()];
      const { code, url } = newSource();
      await owner.query(
        `insert into corpus_sources (id, code, title, kind, url, article_prefixes)
         values ($1, $2, 'Norma anterior', 'law', $3, '{2.2.21.,2.2.3.}')`,
        [sourceId, code, url],
      );
      await owner.query(
        `insert into corpus_versions
           (id, source_id, content_sha256, raw_sha256, raw_object_key, retrieved_at, article_count)
         values ($1, $2, $3, 'r', 'k', now(), 1)`,
        [versionId, sourceId, text],
      );

      const scope = ['2.2.3', '2.2.21'];
      expect((await corpus.findSource(code))?.articlePrefixes).toEqual(scope);
      expect((await corpus.findVersion(versionId))?.articlePrefixes).toEqual(scope);
      expect((await corpus.findVersionByContent(sourceId, text, scope))?.id).toBe(versionId);
      expect(await corpus.findVersionByContent(sourceId, text, [])).toBeNull();
      await approve(versionId, sourceId, '2026-12-09');
      expect(
        (await corpus.listEffectiveSources({ asOf: '2026-12-31' })).find((s) => s.code === code),
      ).toMatchObject({ articlePrefixes: scope, effectiveFrom: '2026-12-09', versionId });
    });

    it('tells the same text with another scope apart, and lists the scope in force (CA8)', async () => {
      const { source, versions } = await plantScoped(['2.2.21'], ['2.2.5', '2.2.21']);
      const [narrow, wide] = versions;
      if (!narrow || !wide) throw new Error('two versions');
      const inForce = async () =>
        (await corpus.listEffectiveSources({ asOf: '2026-12-31' })).find(
          (s) => s.code === source.code,
        );

      expect(await corpus.saveVersion(narrow, [], 'm')).toBe(true);
      await approve(narrow.id, source.id, '2026-12-09');
      expect(await corpus.saveVersion(wide, [], 'm')).toBe(true);

      expect(await corpus.saveVersion({ ...wide, id: newId() }, [], 'm')).toBe(false);
      expect(await corpus.findVersionByContent(source.id, text, ['2.2.5', '2.2.21'])).toEqual(wide);
      expect((await corpus.findLatestVersion(source.id))?.articlePrefixes).toEqual([
        '2.2.5',
        '2.2.21',
      ]);
      expect((await inForce())?.articlePrefixes).toEqual(['2.2.21']);
      await approve(wide.id, source.id, '2026-12-10');
      expect(await inForce()).toMatchObject({
        articlePrefixes: ['2.2.5', '2.2.21'],
        effectiveFrom: '2026-12-10',
      });
    });

    it('goes back to a scope already replaced, once (CA10)', async () => {
      const { source, versions } = await plantScoped(['2.2.21'], ['2.2.5', '2.2.21'], ['2.2.21']);
      const [narrow, wide, again] = versions;
      if (!narrow || !wide || !again) throw new Error('three versions');
      await corpus.saveVersion(narrow, [], 'm');
      await approve(narrow.id, source.id, '2026-12-09');
      await corpus.saveVersion(wide, [], 'm');
      await approve(wide.id, source.id, '2026-12-10');

      expect(await corpus.findVersionByContent(source.id, text, ['2.2.21'])).toBeNull();
      const saved = await Promise.all(
        [again, { ...again, id: newId() }].map((v) => corpus.saveVersion(v, [], 'm')),
      );

      expect(saved.filter(Boolean)).toHaveLength(1);
    });
  });

  describe('reactivation', () => {
    const reactivationOf = (versionId: string, sourceId: string, effectiveFrom: string) => ({
      versionId,
      sourceId,
      effectiveFrom,
      approvedBy: 'Operador',
      approvedByUserId: newId(),
      note: 'Se retiró por error',
    });

    async function plantRetired() {
      const { source, version } = await plantVersion();
      await approve(version.id, source.id, '2026-12-09');
      await corpus.saveRetirement({
        sourceId: source.id,
        retiredFrom: '2027-01-01',
        retiredBy: 'Operador',
        note: 'Derogada',
      });
      return { source, version };
    }

    it('brings the last approved version back from its date (CA13)', async () => {
      const { source, version } = await plantRetired();
      const reactivation = reactivationOf(version.id, source.id, '2027-03-01');

      expect(await corpus.saveReactivation(reactivation)).toBe(true);

      expect(await corpus.listApprovals(source.id)).toMatchObject([
        { versionId: version.id, effectiveFrom: '2026-12-09' },
        reactivation,
      ]);
      expect(await catalogOf(source.code, '2027-02-28')).toEqual([]);
      expect(await catalogOf(source.code, '2027-03-01')).toHaveLength(4);
      expect((await corpus.listCandidates()).map((c) => c.versionId)).not.toContain(version.id);
    });

    it('is refused while in force, not after the retirement, or for another version', async () => {
      const { source, version } = await plantVersion();
      await approve(version.id, source.id, '2026-12-09');
      expect(
        await corpus.saveReactivation(reactivationOf(version.id, source.id, '2027-03-01')),
      ).toBe(false);

      const retired = await plantRetired();
      const other = newVersion(retired.source, 'e'.repeat(64));
      await corpus.saveVersion(other, [], 'm');
      for (const [versionId, date] of [
        [retired.version.id, '2027-01-01'],
        [other.id, '2027-03-01'],
      ] as const) {
        expect(
          await corpus.saveReactivation(reactivationOf(versionId, retired.source.id, date)),
        ).toBe(false);
      }
    });

    it('lets only one of two reactivations win when they arrive together', async () => {
      for (let round = 0; round < 5; round++) {
        const { source, version } = await plantRetired();

        const saved = await Promise.all(
          ['2027-03-01', '2027-04-01'].map((date) =>
            corpus.saveReactivation(reactivationOf(version.id, source.id, date)),
          ),
        );

        expect(saved.filter(Boolean)).toHaveLength(1);
        expect(await corpus.listApprovals(source.id)).toHaveLength(2);
      }
    });
  });

  describe('findEmbeddings (CA11)', () => {
    const model = 'gemini-embedding-2';
    const textOf = ({ heading, body }: { heading: string; body: string }) => ({ heading, body });

    it('answers in order the vectors of the same norm, null for a new or unindexed text', async () => {
      const { source, chunks } = await plantVersion();
      const [preamble, article, literal] = chunks;
      if (!preamble || !article || !literal) throw new Error('chunks');

      expect(
        await corpus.findEmbeddings(source.id, model, [
          textOf(literal),
          { heading: article.heading, body: 'Texto nuevo' },
          { heading: 'Otro título', body: article.body },
          textOf(preamble),
          textOf(article),
          textOf(literal),
        ]),
      ).toEqual([axis(1), null, null, null, axis(0), axis(1)]);
      expect(await corpus.findEmbeddings(source.id, model, [])).toEqual([]);
    });

    it('reads them from a dismissed version too, never from another norm or model', async () => {
      const { source, version, chunks } = await plantVersion();
      const stranger = await plantVersion();
      const texts = chunks.slice(1, 2).map(textOf);
      await corpus.saveDismissal(dismissalOf(version.id, source.id));

      expect(await corpus.findEmbeddings(source.id, model, texts)).toEqual([axis(0)]);
      expect(await corpus.findEmbeddings(source.id, 'otro-modelo', texts)).toEqual([null]);
      expect(await corpus.findEmbeddings(stranger.source.id, model, texts)).toEqual([null]);
    });
  });

  describe('the corpus tables are append-only (CA6)', () => {
    const tables = [
      'corpus_sources',
      'corpus_versions',
      'corpus_version_approvals',
      'corpus_version_dismissals',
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
      const dismissed = newVersion(source, 'd'.repeat(64));
      await corpus.saveVersion(dismissed, [], 'm');
      await corpus.saveDismissal(dismissalOf(dismissed.id, source.id));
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
