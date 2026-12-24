import { describe, expect, it } from 'vitest';
import { annulEntityDocumentEvent } from './annul-entity-document-event.ts';
import type { RegulationText } from '../domain/regulation-text.ts';
import { newId } from '@app/kernel/id';
import { addCorpusSource } from './add-corpus-source.ts';
import { approveCorpusVersion } from './approve-corpus-version.ts';
import { ingestCorpusFile } from './ingest-corpus-file.ts';
import { ingestCorpusSource } from './ingest-corpus-source.ts';
import { retireCorpusSource } from './retire-corpus-source.ts';
import type { CorpusRetrievalProfile } from './retrieval-profile.ts';
import { searchCorpus } from './search-corpus.ts';
import {
  documentActions,
  guideFindingsSection,
  guideLines,
  type InMemoryRegulations,
  layoutBytes,
  plantCandidates,
  plantHead,
  procedureLines,
  regulationText,
  statuteLines,
  testDocuments,
  testGuide,
  testGuideFile,
  testSources,
  testOperator,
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
      actor: testOperator,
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
      actor: testOperator,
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

  it('filters by norm: other norms never come out and their references are outside the selection (CA11)', async () => {
    const { search } = await setup();
    const documentCodes = ['LEY-87-1993'];

    const results = sourceOf(
      await search('informes de evaluación del control interno', { documentCodes }),
    );
    const reference = await search('Decreto 1083, artículo 2.2.21.4.9', { documentCodes });

    expect(new Set(results.map((r) => r.citation.documentCode))).toEqual(new Set(['LEY-87-1993']));
    expect(reference).toMatchObject({
      ok: true,
      value: {
        outcome: 'no_source',
        reason: { code: 'outside_selection', document: 'DEC-1083-2015' },
      },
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

// The codes a search cited; none when it answered no source.
const codesOf = (result: Awaited<ReturnType<typeof searchCorpus>>) =>
  result.ok && result.value.outcome === 'source'
    ? result.value.results.map((r) => r.citation.documentCode)
    : [];

describe('searchCorpus with the entity scope', () => {
  async function entitySetup() {
    const { regulations, search } = await setup();
    const head = plantHead(regulations);
    const otherHead = plantHead(regulations);
    const { entityId } = head;
    const otherEntity = otherHead.entityId;
    const { planted, retire } = documentActions(regulations, head);
    await planted();
    await planted({ ...testDocuments.statute, bytes: layoutBytes(statuteLines) });
    await documentActions(regulations, otherHead).planted({ code: 'PR-EM-77' });
    const scoped = (query: string, input: Partial<Parameters<typeof searchCorpus>[1]> = {}) =>
      search(query, { scope: { entityId }, ...input });
    return { regulations, head, retire, entityId, otherEntity, search, scoped };
  }

  it('finds the entity documents with the national norms, cited by file and version', async () => {
    const { scoped } = await entitySetup();

    const results = sourceOf(
      await scoped('auditor presenta los hallazgos en la reunión de cierre'),
    );

    expect(results[0]?.citation).toEqual({
      documentCode: 'PR-EM-01',
      documentTitle: testDocuments.procedure.title,
      versionId: expect.any(String) as unknown,
      effectiveFrom: '2024-09-09',
      officialVersion: '09',
      sourceFile: testDocuments.procedure.sourceFile,
      locator: {
        kind: 'document_section',
        path: '5. CONTENIDO › Actividad 8 «Realizar la Reunión de Cierre»',
        pages: [1],
      },
      quote: procedureLines[3]?.text,
      text: 'PR-EM-01 v09, 5. CONTENIDO › Actividad 8 «Realizar la Reunión de Cierre», p. 1',
    });
  });

  it('rejects a scope whose entity id is not a UUID, before reading anything', async () => {
    const { regulations, scoped } = await entitySetup();
    const calls = regulations.store.embeddingCalls;

    expect(await scoped('reunión de cierre', { scope: { entityId: 'alcaldia-a' } })).toEqual({
      ok: false,
      error: 'invalid_entity',
    });
    expect(regulations.store.embeddingCalls).toBe(calls);
  });

  it('never returns the documents of another entity, nor any without the scope (CA4)', async () => {
    const { search, scoped } = await entitySetup();
    const query = 'auditor presenta los hallazgos en la reunión de cierre';

    expect(codesOf(await scoped(query))).toContain('PR-EM-01');
    expect(codesOf(await scoped(query))).not.toContain('PR-EM-77');
    expect(codesOf(await search(query)).filter((c) => c.startsWith('PR-'))).toEqual([]);
  });

  it('answers none_selected when the audit chose no norm, without calling the model (CA8)', async () => {
    const { regulations, scoped } = await entitySetup();
    const calls = regulations.store.embeddingCalls;

    expect(await scoped('reunión de cierre', { documentCodes: [] })).toEqual({
      ok: true,
      value: {
        outcome: 'no_source',
        reason: { code: 'none_selected' },
        profileId: 'test-profile',
        asOf,
      },
    });
    expect(regulations.store.embeddingCalls).toBe(calls);
  });

  it('always includes the entity documents next to the chosen norms (CA8)', async () => {
    const { scoped } = await entitySetup();

    const results = sourceOf(
      await scoped('auditor presenta los hallazgos en la reunión de cierre', {
        documentCodes: ['LEY-87-1993'],
      }),
    );

    expect(new Set(results.map((r) => r.citation.documentCode))).toEqual(
      new Set(['PR-EM-01', 'EST-AUD-INT', 'LEY-87-1993']),
    );
  });

  it('puts the referenced activity first, and answers missing_section for an unknown one', async () => {
    const { scoped } = await entitySetup();

    const found = sourceOf(
      await scoped('¿Qué dice la actividad Elaborar el Informe del PR EM 01?'),
    );
    const missing = await scoped('actividad «Elaborar el presupuesto» del PR-EM-01');

    expect(found[0]).toMatchObject({
      viaReference: true,
      citation: { locator: { path: '5. CONTENIDO › Actividad 9 «Elaborar el Informe»' } },
    });
    expect(missing).toMatchObject({
      ok: true,
      value: {
        outcome: 'no_source',
        reason: {
          code: 'missing_section',
          document: 'PR-EM-01',
          section: 'Elaborar el presupuesto',
        },
      },
    });
  });

  it('keeps a retired norm before its date and answers retired from it (CA6)', async () => {
    const { regulations, scoped } = await entitySetup();
    await retireCorpusSource(regulations.deps, {
      code: 'LEY-87-1993',
      retiredFrom: '2027-01-01',
      actor: testOperator,
      retirementId: newId(),
      note: 'Derogada',
    });
    const query = 'artículo 12 de la Ley 87';

    expect(sourceOf(await scoped(query, { asOf: '2026-12-31' }))[0]?.citation.documentCode).toBe(
      'LEY-87-1993',
    );
    expect(await scoped(query, { asOf: '2027-01-01' })).toMatchObject({
      ok: true,
      value: {
        outcome: 'no_source',
        reason: { code: 'retired', document: 'LEY-87-1993', retiredFrom: '2027-01-01' },
      },
    });
    const byMeaning = await scoped('funciones del auditor interno, planear y verificar', {
      asOf: '2027-01-01',
    });
    expect(codesOf(byMeaning)).not.toContain('LEY-87-1993');
  });

  it('keeps a retired entity document before its date and answers retired from it (CA6)', async () => {
    const { regulations, head, retire, scoped } = await entitySetup();
    const retired = await retire({ retiredFrom: '2027-01-01' });
    if (!retired.ok) throw new Error(retired.error);
    const query = 'auditor presenta los hallazgos en la reunión de cierre';

    expect(sourceOf(await scoped(query, { asOf: '2026-12-31' }))[0]?.citation.documentCode).toBe(
      'PR-EM-01',
    );
    expect(codesOf(await scoped(query, { asOf: '2027-01-01' }))).not.toContain('PR-EM-01');
    expect(await scoped('¿Qué dice el PR-EM-01?', { asOf: '2027-01-01' })).toMatchObject({
      ok: true,
      value: {
        outcome: 'no_source',
        reason: { code: 'retired', document: 'PR-EM-01', retiredFrom: '2027-01-01' },
      },
    });

    await annulEntityDocumentEvent(regulations.deps, {
      actor: head,
      event: { type: 'retirement', id: retired.value.retirementId },
      note: 'Fecha equivocada',
    });
    expect(codesOf(await scoped(query, { asOf: '2027-01-01' }))).toContain('PR-EM-01');
  });
});

describe('searchCorpus with the Guide', () => {
  async function guideSetup() {
    const { regulations, search } = await setup();
    await addCorpusSource(regulations.deps, {
      actor: testOperator,
      sourceId: newId(),
      ...testGuide,
    });
    const ingested = await ingestCorpusFile(regulations.deps, {
      code: testGuide.code,
      ...testGuideFile,
      bytes: layoutBytes(guideLines, 114),
    });
    if (!ingested.ok) throw new Error(ingested.error);
    const approved = await approveCorpusVersion(regulations.deps, {
      versionId: ingested.value.versionId,
      effectiveFrom: '2026-07-01',
      actor: testOperator,
      note: 'Versión 5',
    });
    if (!approved.ok) throw new Error(approved.error);
    const chosen = { documentCodes: ['LEY-87-1993', testGuide.code] };
    return { search, chosen, versionId: ingested.value.versionId };
  }

  it('puts the section a numeral names first, cited by title, version, path, pages, URL and file (CA4, CA5)', async () => {
    const { search, chosen, versionId } = await guideSetup();

    const [first] = sourceOf(await search('numeral 5.2.4 de la Guía', chosen));

    expect(first?.viaReference).toBe(true);
    expect(first?.citation).toEqual({
      documentCode: testGuide.code,
      documentTitle: testGuide.title,
      versionId,
      effectiveFrom: '2026-07-01',
      officialVersion: '5',
      sourceUrl: testGuide.url,
      sourceFile: testGuideFile.sourceFile,
      locator: { kind: 'document_section', path: guideFindingsSection, pages: [3] },
      quote: 'Cada hallazgo se documenta con su condición, criterio, causa y efecto.',
      text: `${testGuide.title} v5, ${guideFindingsSection}, p. 3`,
    });
  });

  it('answers missing_section for a numeral it lacks and outside_selection when not chosen (CA5)', async () => {
    const { search, chosen } = await guideSetup();

    expect(await search('numeral 9.9 de la Guía', chosen)).toMatchObject({
      ok: true,
      value: {
        outcome: 'no_source',
        reason: { code: 'missing_section', document: testGuide.code, section: '9.9' },
      },
    });
    expect(
      await search('numeral 5.2.4 de la Guía', { documentCodes: ['LEY-87-1993'] }),
    ).toMatchObject({
      ok: true,
      value: {
        outcome: 'no_source',
        reason: { code: 'outside_selection', document: testGuide.code },
      },
    });
  });

  it('finds the Guide by meaning, but never before its effective date (CA5)', async () => {
    const { search, chosen } = await guideSetup();
    const query = 'hallazgo condición criterio causa efecto';

    const effective = sourceOf(await search(query, chosen));
    const before = await search(query, { ...chosen, asOf: '2026-06-30' });

    expect(effective[0]?.citation.documentCode).toBe(testGuide.code);
    expect(
      before.ok && before.value.outcome === 'source'
        ? before.value.results.map((r) => r.citation.documentCode)
        : [],
    ).not.toContain(testGuide.code);
  });
});
