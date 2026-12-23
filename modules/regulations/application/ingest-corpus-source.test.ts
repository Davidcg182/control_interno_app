import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import type { RegulationText } from '../domain/regulation-text.ts';
import { addCorpusSource } from './add-corpus-source.ts';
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

    expect(await ingest()).toEqual({ ok: false, error: 'no_articles_in_scope' });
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

type Regulations = ReturnType<typeof createInMemoryRegulations>;
