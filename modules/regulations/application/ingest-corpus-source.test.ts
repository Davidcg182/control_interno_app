import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import type { RegulationText } from '../domain/regulation-text.ts';
import { addCorpusSource } from './add-corpus-source.ts';
import { approveCorpusVersion } from './approve-corpus-version.ts';
import { dismissCorpusVersion } from './dismiss-corpus-version.ts';
import { ingestCorpusSource } from './ingest-corpus-source.ts';
import {
  createInMemoryRegulations,
  regulationText,
  testGuide,
  testOperator,
} from './testing/index.ts';

const url = 'https://cancilleria.gov.co/sites/default/files/Normograma/docs/ley_0087_1993.htm';
const ley87 = { code: 'LEY-87-1993', title: 'Ley 87 de 1993', kind: 'law', url } as const;

const text: RegulationText = regulationText({
  '12': [
    'Serán funciones del auditor:',
    'a) Planear la verificación;',
    'b) Verificar los controles;',
  ],
  '14': ['El jefe de control interno presentará informes.'],
});

async function setup(
  source: Omit<Parameters<typeof addCorpusSource>[1], 'actor' | 'sourceId'> = ley87,
) {
  const regulations = createInMemoryRegulations();
  const added = await addCorpusSource(regulations.deps, {
    actor: testOperator,
    sourceId: newId(),
    ...source,
  });
  if (!added.ok) throw new Error(added.error);
  return { regulations, ingest: () => ingestCorpusSource(regulations.deps, { code: source.code }) };
}

describe('ingestCorpusSource', () => {
  it('stores a candidate version with its chunks, vectors and the original copy', async () => {
    const { regulations, ingest } = await setup();
    const raw = regulations.serve(url, text);

    const result = await ingest();

    if (!result.ok) throw new Error(result.error);
    expect(result.value).toEqual({
      status: 'created',
      versionId: expect.any(String) as unknown,
      articleCount: 2,
      chunkCount: 4,
      indexableCount: 4,
    });
    const [version] = regulations.store.versions;
    expect(version).toMatchObject({
      id: result.value.versionId,
      sourceCode: 'LEY-87-1993',
      contentSha256: regulations.contentHashOf(text),
      rawSha256: regulations.sha256Of(raw),
      rawObjectKey: `regulations/LEY-87-1993/${regulations.sha256Of(raw)}.html`,
      retrievedAt: regulations.now().toISOString(),
      articleCount: 2,
    });
    expect(regulations.store.objects.get(version?.rawObjectKey ?? '')).toEqual(raw);
    const chunks = regulations.store.chunks.filter((c) => c.versionId === version?.id);
    expect(chunks.map((c) => c.locator)).toEqual([
      { kind: 'article', article: '12' },
      { kind: 'article', article: '12', literal: 'a' },
      { kind: 'article', article: '12', literal: 'b' },
      { kind: 'article', article: '14' },
    ]);
    expect(chunks.every((c) => c.embedding?.length === regulations.deps.embedder.dimensions)).toBe(
      true,
    );
    expect(regulations.store.approvals).toEqual([]);
  });

  it('quotes the notes of the publisher but does not give them to the model', async () => {
    const { regulations, ingest } = await setup();
    const note = '<Artículo modificado por el artículo 8o. de la Ley 1474 de 2011>';
    regulations.serve(
      url,
      regulationText({ '11': [`ARTÍCULO 11. DESIGNACIÓN. ${note} El jefe.`] }),
    );

    await ingest();

    expect(regulations.store.chunks[0]?.body).toContain(note);
    expect(regulations.store.embeddedTexts).toEqual(['ARTÍCULO 11. DESIGNACIÓN. El jefe.']);
  });

  it('answers unchanged for the same text without calling the model or storing a version (CA2)', async () => {
    const { regulations, ingest } = await setup();
    regulations.serve(url, text);
    const first = await ingest();
    const calls = regulations.store.embeddingCalls;
    regulations.serve(url, text, { markup: 'otro anuncio' });

    const again = await ingest();

    if (!first.ok) throw new Error(first.error);
    expect(again).toEqual({
      ok: true,
      value: { status: 'unchanged', versionId: first.value.versionId },
    });
    expect(regulations.store.embeddingCalls).toBe(calls);
    expect(regulations.store.versions).toHaveLength(1);
  });

  it('stores a second candidate when the text changes', async () => {
    const { regulations, ingest } = await setup();
    regulations.serve(url, text);
    await ingest();
    regulations.serve(url, regulationText({ '12': ['Texto modificado.'] }));

    const result = await ingest();

    expect(result.ok && result.value.status).toBe('created');
    expect(regulations.store.versions).toHaveLength(2);
  });

  it('keeps only the articles under the source prefixes (CA1)', async () => {
    const { regulations, ingest } = await setup({
      code: 'DEC-1083-2015',
      title: 'Decreto 1083 de 2015',
      kind: 'decree',
      url,
      articlePrefixes: ['2.2.21.', '2.2.23.'],
    });
    regulations.serve(
      url,
      regulationText({
        '2.2.5.5.50': ['Vacaciones.'],
        '2.2.21.4.9': ['Informes.'],
        '2.2.23.1': ['MECI.'],
      }),
    );

    const result = await ingest();

    expect(result).toMatchObject({ ok: true, value: { articleCount: 2, chunkCount: 2 } });
    expect(
      regulations.store.chunks.map((c) => c.locator.kind === 'article' && c.locator.article),
    ).toEqual(['2.2.21.4.9', '2.2.23.1']);
  });

  it.each([
    [
      'the download fails',
      'fetch_failed',
      (r: Regulations) => {
        r.fetchFails(url, 'timeout');
      },
    ],
    [
      'the parser fails',
      'parse_failed',
      (r: Regulations) => {
        r.parserFails('markers_not_found');
      },
    ],
    [
      'the model fails',
      'embedding_unavailable',
      (r: Regulations) => {
        r.embedderFails();
      },
    ],
  ] as const)('stores nothing when %s (CA3)', async (_case, error, fail) => {
    const { regulations, ingest } = await setup();
    regulations.serve(url, text);
    fail(regulations);

    const result = await ingest();

    expect(result).toMatchObject({ ok: false, error });
    expect(regulations.store.versions).toEqual([]);
    expect(regulations.store.chunks).toEqual([]);
  });

  it('says what failed in the download and the parser', async () => {
    const { regulations, ingest } = await setup();
    regulations.serve(url, text);
    regulations.fetchFails(url, 'too_large');
    expect(await ingest()).toEqual({ ok: false, error: 'fetch_failed', failure: 'too_large' });

    regulations.serve(url, text);
    regulations.parserFails('unknown_entity');
    expect(await ingest()).toEqual({ ok: false, error: 'parse_failed', failure: 'unknown_entity' });
  });

  it('rejects a text without articles in scope and an unknown source, storing nothing', async () => {
    const { regulations, ingest } = await setup();
    regulations.serve(url, regulationText({}));

    expect(await ingest()).toEqual({
      ok: false,
      error: 'no_articles_in_scope',
      missingArticles: [],
    });
    expect(await ingestCorpusSource(regulations.deps, { code: 'LEY-80-1993' })).toEqual({
      ok: false,
      error: 'source_not_found',
    });
    expect(regulations.store.versions).toEqual([]);
  });

  it('asks for the file of a guide instead of downloading it', async () => {
    const { regulations, ingest } = await setup(testGuide);

    expect(await ingest()).toEqual({ ok: false, error: 'source_needs_file' });
    expect(regulations.store.versions).toEqual([]);
  });
});

describe('the scope of a load', () => {
  const decree = {
    code: 'DEC-1083-2015',
    title: 'Decreto 1083 de 2015',
    kind: 'decree',
    url,
    articlePrefixes: ['2.2.21'],
  } as const;
  const decreeText = regulationText({
    '2.2.5.1.1': ['Nombramiento.'],
    '2.2.5.1.2': ['Posesión.'],
    '2.2.21.4.9': ['Informes.'],
    '2.2.50.1': ['Otra materia.'],
  });

  async function plantDecree() {
    const { regulations } = await setup(decree);
    regulations.serve(url, decreeText);
    let day = 9;
    const load = async (articlePrefixes?: string[]) => {
      const result = await ingestCorpusSource(regulations.deps, {
        code: decree.code,
        ...(articlePrefixes ? { articlePrefixes } : {}),
      });
      if (!result.ok) throw new Error(result.error);
      return result.value;
    };
    const approve = async (versionId: string) => {
      const approved = await approveCorpusVersion(regulations.deps, {
        actor: testOperator,
        versionId,
        effectiveFrom: `2026-12-${String(day++).padStart(2, '0')}`,
        note: 'Carga',
      });
      if (!approved.ok) throw new Error(approved.error);
    };
    return {
      regulations,
      load,
      approve,
      scopes: () => regulations.store.versions.map((v) => v.articlePrefixes),
      articlesOf: (versionId: string) =>
        regulations.store.chunks
          .filter((c) => c.versionId === versionId)
          .map((c) => c.locator.kind === 'article' && c.locator.article),
      // What the model received since the last call.
      sentToModel: () => regulations.store.embeddedTexts.splice(0),
    };
  }

  it('is the one asked for, and the same text makes another candidate (CA8, CA11)', async () => {
    const s = await plantDecree();
    const first = await s.load();
    await s.approve(first.versionId);
    expect(s.sentToModel()).toEqual(['Informes.']);

    const wider = await s.load(['2.2.5', '2.2.21']);

    expect(wider.status).toBe('created');
    expect(s.articlesOf(wider.versionId)).toEqual(['2.2.5.1.1', '2.2.5.1.2', '2.2.21.4.9']);
    expect(s.scopes()).toEqual([['2.2.21'], ['2.2.5', '2.2.21']]);
    expect(s.sentToModel()).toEqual(['Nombramiento.', 'Posesión.']);
    const vectorOf = (versionId: string) =>
      s.regulations.store.chunks.find((c) => c.versionId === versionId && c.body === 'Informes.')
        ?.embedding;
    expect(vectorOf(wider.versionId)).toEqual(vectorOf(first.versionId));
    expect(s.regulations.store.approvals).toHaveLength(1);
  });

  it('is by default that of the last version, unless it was dismissed (CA12)', async () => {
    const s = await plantDecree();
    await s.approve((await s.load()).versionId);
    const wider = await s.load(['2.2.5', '2.2.21']);

    expect(await s.load()).toEqual({ status: 'unchanged', versionId: wider.versionId });
    await dismissCorpusVersion(s.regulations.deps, {
      actor: testOperator,
      versionId: wider.versionId,
      note: 'No hacía falta',
    });
    s.regulations.serve(url, regulationText({ '2.2.21.4.9': ['Informes trimestrales.'] }));
    await s.load();

    expect(s.scopes().at(-1)).toEqual(['2.2.21']);
  });

  it('can become the whole norm', async () => {
    const s = await plantDecree();
    await s.load();

    const whole = await s.load([]);

    expect(s.articlesOf(whole.versionId)).toHaveLength(4);
    expect(await s.load()).toEqual({ status: 'unchanged', versionId: whole.versionId });
  });

  it('goes back to an earlier one without calling the model (CA10, CA11)', async () => {
    const s = await plantDecree();
    await s.approve((await s.load()).versionId);
    await s.approve((await s.load(['2.2.5', '2.2.21'])).versionId);
    const calls = s.regulations.store.embeddingCalls;

    const back = await s.load(['2.2.21']);

    expect(back.status).toBe('created');
    expect(s.articlesOf(back.versionId)).toEqual(['2.2.21.4.9']);
    expect(s.regulations.store.embeddingCalls).toBe(calls);
    expect(s.regulations.store.chunks.at(-1)?.embedding).not.toBeNull();
  });

  it('goes back to an earlier text (CA10)', async () => {
    const s = await plantDecree();
    await s.approve((await s.load()).versionId);
    s.regulations.serve(url, regulationText({ '2.2.21.4.9': ['Informes trimestrales.'] }));
    await s.approve((await s.load()).versionId);
    s.regulations.serve(url, decreeText);

    expect((await s.load()).status).toBe('created');
    expect(s.regulations.store.versions).toHaveLength(3);
  });

  it('fails whole when the norm lacks an article asked for, and says which (CA9)', async () => {
    const s = await plantDecree();

    expect(
      await ingestCorpusSource(s.regulations.deps, {
        code: decree.code,
        articlePrefixes: ['2.2.5.1.1', '2.2.6', '2.2.21.9'],
      }),
    ).toEqual({
      ok: false,
      error: 'no_articles_in_scope',
      missingArticles: ['2.2.6', '2.2.21.9'],
    });
    expect(s.regulations.store.versions).toEqual([]);
    expect(s.regulations.store.embeddingCalls).toBe(0);
  });
});

type Regulations = ReturnType<typeof createInMemoryRegulations>;
