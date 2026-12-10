import { describe, expect, it } from 'vitest';
import type { RegulationText } from '../domain/regulation-text.ts';
import { approveCorpusVersion } from './approve-corpus-version.ts';
import { ingestCorpusSource } from './ingest-corpus-source.ts';
import type { CorpusRetrievalProfile } from './retrieval-profile.ts';
import { searchCorpus } from './search-corpus.ts';
import {
  type InMemoryRegulations,
  plantCandidates,
  regulationText,
  testSources,
} from './testing/index.ts';

const profile: CorpusRetrievalProfile = {
  id: 'test-profile',
  model: 'fake-words',
  dimensions: 64,
  minSimilarity: 0.5,
  k: 5,
  calibratedOn: '2026-12-09',
};

const ley87 = regulationText({
  '12': [
    'Serán funciones del auditor interno las siguientes:',
    'a) Planear, dirigir y organizar la verificación del sistema;',
    'b) Verificar que los controles estén formalmente establecidos;',
  ],
  '14': ['El jefe de control interno presentará informes de evaluación a la dirección.'],
});

const dec1083 = regulationText({
  '2.2.21.4.9': [
    'Los jefes de control interno presentarán los siguientes informes:',
    '1. Ejecutivo anual de evaluación del sistema.',
    '2. Pormenorizado del estado del control interno.',
  ],
  '2.2.21.2.4': [
    'Los facilitadores son los siguientes:',
    '6. La Oficina de Control Interno, a la cual le corresponde:',
    'a) Medir y evaluar la eficiencia de los demás controles;',
  ],
});

const dec648: RegulationText = {
  preamble: [],
  articles: [
    {
      number: '16',
      title: '',
      segments: [
        {
          quoted: false,
          paragraphs: [{ text: 'Adiciónese al Capítulo 4 los siguientes artículos:' }],
        },
        {
          quoted: true,
          compiledArticle: '2.2.21.4.9',
          paragraphs: [{ text: '“Artículo 2.2.21.4.9 Informes.' }],
        },
      ],
    },
  ],
  closing: [],
};

const asOf = '2026-12-31';

async function approveAll(regulations: InMemoryRegulations, versions: Record<string, string>) {
  for (const versionId of Object.values(versions)) {
    const approved = await approveCorpusVersion(regulations.deps, {
      versionId,
      effectiveFrom: '2026-12-09',
      approvedBy: 'Operador',
      note: 'Carga inicial',
    });
    if (!approved.ok) throw new Error(approved.error);
  }
}

async function setup({ approve = true } = {}) {
  const { regulations, versions } = await plantCandidates({ ley87, dec1083, dec648 });
  if (approve) await approveAll(regulations, versions);
  const search = (query: string, input: Partial<Parameters<typeof searchCorpus>[1]> = {}) =>
    searchCorpus({ ...regulations.deps, profile }, { query, asOf, ...input });
  return { regulations, search };
}

const sourceOf = (result: Awaited<ReturnType<typeof searchCorpus>>) => {
  if (!result.ok) throw new Error(result.error);
  if (result.value.outcome !== 'source') throw new Error(`no source: ${result.value.reason.code}`);
  return result.value.results;
};

describe('searchCorpus', () => {
  it('puts the referenced article first, ahead of closer meanings (CA7)', async () => {
    const { search } = await setup();

    const results = sourceOf(await search('informes de evaluación del artículo 12 de la Ley 87'));

    expect(results[0]).toMatchObject({
      rank: 1,
      viaReference: true,
      citation: {
        documentCode: 'LEY-87-1993',
        locator: { kind: 'article', article: '12' },
        text: expect.stringMatching(/^Ley 87 de 1993, art\. 12/) as unknown,
      },
    });
    expect(
      results
        .slice(0, 3)
        .every((r) => r.citation.locator.kind === 'article' && r.citation.locator.article === '12'),
    ).toBe(true);
  });

  it('answers a literal, a numeral and a decimal article (CA7)', async () => {
    const { search } = await setup();

    const literal = sourceOf(await search('literal b del artículo 12 de la Ley 87 de 1993'));
    const numeral = sourceOf(await search('numeral 2 del artículo 2.2.21.4.9 del Decreto 1083'));

    expect(literal[0]?.citation).toMatchObject({
      locator: { article: '12', literal: 'b' },
      text: 'Ley 87 de 1993, art. 12, lit. b)',
      quote: 'b) Verificar que los controles estén formalmente establecidos;',
    });
    expect(numeral[0]?.citation.text).toBe('Decreto 1083 de 2015, art. 2.2.21.4.9, num. 2');
  });

  it('cites a literal nested in a numeral by both, numeral first', async () => {
    const { search } = await setup();

    const results = sourceOf(
      await search('literal a del numeral 6 del artículo 2.2.21.2.4 del Decreto 1083'),
    );

    expect(results[0]?.citation.text).toBe(
      'Decreto 1083 de 2015, art. 2.2.21.2.4, num. 6, lit. a)',
    );
  });

  it('redirects an article of a modifying decree to the compiled article it changes (CA7)', async () => {
    const { search } = await setup();

    const results = sourceOf(await search('Decreto 648 de 2017, artículo 16'));

    expect(results[0]).toMatchObject({
      viaReference: true,
      citation: { documentCode: 'DEC-1083-2015', locator: { article: '2.2.21.4.9' } },
    });
  });

  it.each([
    [
      '¿Qué dice el artículo 45 de la Ley 87?',
      { code: 'missing_article', document: 'LEY-87-1993', article: '45' },
    ],
    [
      'literal z del artículo 12 de la Ley 87',
      { code: 'missing_literal', document: 'LEY-87-1993', article: '12', literal: 'z' },
    ],
    ['artículo 12 de la Ley 80 de 1993', { code: 'missing_document', document: 'LEY-80-1993' }],
    [
      'Decreto 1083, artículo 2.2.5.5.50',
      { code: 'missing_article', document: 'DEC-1083-2015', article: '2.2.5.5.50' },
    ],
  ])('answers no source for "%s" without calling the model (CA8)', async (query, reason) => {
    const { regulations, search } = await setup();
    const calls = regulations.store.embeddingCalls;

    expect(await search(query)).toEqual({
      ok: true,
      value: { outcome: 'no_source', reason, profileId: 'test-profile', asOf },
    });
    expect(regulations.store.embeddingCalls).toBe(calls);
  });

  it('answers no source below the threshold with the best similarity (CA8)', async () => {
    const { search } = await setup();

    const result = await search('¿Cuál es el plazo para liquidar un contrato estatal?');

    expect(result).toMatchObject({
      ok: true,
      value: { outcome: 'no_source', reason: { code: 'below_threshold', threshold: 0.5 } },
    });
    if (
      result.ok &&
      result.value.outcome === 'no_source' &&
      result.value.reason.code === 'below_threshold'
    ) {
      expect(result.value.reason.similarity).toBeLessThan(0.5);
    }
  });

  it('answers by meaning with the profile id and only above the threshold', async () => {
    const { search } = await setup();

    const result = await search('informes de evaluación del control interno');

    expect(result.ok && result.value.profileId).toBe('test-profile');
    const results = sourceOf(result);
    expect(results[0]?.similarity).toBeGreaterThanOrEqual(0.5);
    expect(results.map((r) => r.rank)).toEqual(results.map((_, i) => i + 1));
  });

  it('never returns a candidate (CA4)', async () => {
    const { search } = await setup({ approve: false });

    expect(await search('informes de evaluación del control interno')).toMatchObject({
      ok: true,
      value: { outcome: 'no_source', reason: { code: 'empty' } },
    });
    expect(await search('artículo 12 de la Ley 87')).toMatchObject({
      ok: true,
      value: { outcome: 'no_source', reason: { code: 'missing_document' } },
    });
  });

  it('searches the version effective on asOf, never mixing two (CA5)', async () => {
    const { regulations, search } = await setup();
    regulations.serve(
      testSources.ley87.url,
      regulationText({ '12': ['Funciones reformadas del auditor interno.'] }),
    );
    const second = await ingestCorpusSource(regulations.deps, { code: 'LEY-87-1993' });
    if (!second.ok) throw new Error(second.error);
    await approveCorpusVersion(regulations.deps, {
      versionId: second.value.versionId,
      effectiveFrom: '2027-01-01',
      approvedBy: 'Operador',
      note: 'Modificación',
    });

    const before = sourceOf(await search('artículo 12 de la Ley 87', { asOf: '2026-12-31' }));
    const after = sourceOf(await search('artículo 12 de la Ley 87', { asOf: '2027-01-01' }));

    const ley87Versions = (results: typeof before) =>
      new Set(
        results
          .filter((r) => r.citation.documentCode === 'LEY-87-1993')
          .map((r) => r.citation.versionId),
      );
    expect(ley87Versions(before)).toEqual(new Set([before[0]?.citation.versionId]));
    expect(ley87Versions(after)).toEqual(new Set([second.value.versionId]));
    expect(after[0]?.citation).toMatchObject({
      effectiveFrom: '2027-01-01',
      quote: 'Funciones reformadas del auditor interno.',
    });
    expect(before[0]?.citation.versionId).not.toBe(second.value.versionId);
  });

  it('filters by norm: other norms never come out and their references are missing (CA11)', async () => {
    const { search } = await setup();
    const documentCodes = ['LEY-87-1993'];

    const results = sourceOf(
      await search('informes de evaluación del control interno', { documentCodes }),
    );
    const reference = await search('Decreto 1083, artículo 2.2.21.4.9', { documentCodes });

    expect(new Set(results.map((r) => r.citation.documentCode))).toEqual(new Set(['LEY-87-1993']));
    expect(reference).toMatchObject({
      ok: true,
      value: { outcome: 'no_source', reason: { code: 'missing_document', document: 'DEC-1083' } },
    });
  });

  it('fails closed when the model does not answer: an error, never no source (CA9)', async () => {
    const { regulations, search } = await setup();
    regulations.embedderFails();

    expect(await search('informes de evaluación')).toEqual({
      ok: false,
      error: 'embedding_unavailable',
    });
    expect(await search('artículo 12 de la Ley 87')).toEqual({
      ok: false,
      error: 'embedding_unavailable',
    });
  });

  it.each([
    ['invalid_query', ' ', {}],
    ['invalid_query', 'x'.repeat(1001), {}],
    ['invalid_k', 'control interno', { k: 11 }],
    ['invalid_k', 'control interno', { k: 0 }],
    ['invalid_as_of', 'control interno', { asOf: '2026-13-01' }],
    ['invalid_document_code', 'control interno', { documentCodes: ['ley 87'] }],
  ] as const)('rejects %s before calling the model', async (error, query, input) => {
    const { regulations, search } = await setup();
    const calls = regulations.store.embeddingCalls;

    expect(await search(query, input)).toEqual({ ok: false, error });
    expect(regulations.store.embeddingCalls).toBe(calls);
  });

  it('returns k results at most', async () => {
    const { search } = await setup();

    expect(sourceOf(await search('artículo 12 de la Ley 87', { k: 2 }))).toHaveLength(2);
  });
});
