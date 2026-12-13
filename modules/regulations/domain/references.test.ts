import { describe, expect, it } from 'vitest';
import { buildReferenceCatalog, parseReferences, resolveReference } from './references.ts';

const catalog = buildReferenceCatalog([
  { document: 'LEY-87-1993', article: '12', indexable: true },
  { document: 'LEY-87-1993', article: '12', literal: 'e', indexable: true },
  { document: 'LEY-87-1993', article: '12', literal: 'g', indexable: true },
  { document: 'LEY-87-1993', article: '9', indexable: true },
  { document: 'DEC-1083-2015', article: '2.2.21.4.9', indexable: true },
  { document: 'DEC-1083-2015', article: '2.2.21.4.9', numeral: '3', indexable: true },
  { document: 'DEC-1083-2015', article: '2.2.21.1.6', indexable: true },
  { document: 'DEC-648-2017', article: '4', indexable: true },
  {
    document: 'DEC-648-2017',
    article: '4',
    compiledArticle: '2.2.21.1.4',
    compiledIn: 'DEC-1083-2015',
    indexable: false,
  },
  {
    document: 'DEC-648-2017',
    article: '4',
    compiledArticle: '2.2.21.1.6',
    compiledIn: 'DEC-1083-2015',
    indexable: false,
  },
  {
    document: 'DEC-648-2017',
    article: '1',
    compiledArticle: '2.2.5.5.50',
    compiledIn: 'DEC-1083-2015',
    indexable: false,
  },
  { document: 'DEC-648-2017', article: '1', indexable: true },
  { document: 'DEC-648-2017', article: '12', indexable: true },
]);

describe('parseReferences', () => {
  it.each([
    ['¿qué dice el art. 12?', { article: '12' }],
    ['artículo 12', { article: '12' }],
    ['arts. 12 y 13', { article: '12' }],
    ['ARTÍCULO 5o.', { article: '5' }],
    ['art 12 lit. e', { article: '12', literal: 'e' }],
    ['literal e) del artículo 12', { article: '12', literal: 'e' }],
    ['numeral 3 del artículo 2.2.21.4.9', { article: '2.2.21.4.9', numeral: '3' }],
    ['art. 2.2.21.4.9 num. 3', { article: '2.2.21.4.9', numeral: '3' }],
    [
      'literal e) del artículo 12 de la Ley 87 de 1993',
      { document: 'LEY-87-1993', article: '12', literal: 'e' },
    ],
    ['Ley 87, artículo 9', { document: 'LEY-87', article: '9' }],
    ['Decreto 648 de 2017, artículo 4', { document: 'DEC-648-2017', article: '4' }],
    ['Decreto número 1083 de 2015', { document: 'DEC-1083-2015' }],
    ['Decreto Ley 2400 de 1968', { document: 'DEC-2400-1968' }],
    ['Resolución 100 de 2020', { document: 'RES-100-2020' }],
  ])('reads %s', (query, reference) => {
    expect(parseReferences(query)).toEqual([reference]);
  });

  it.each(['programamos las 12 auditorías del año', 'plazo de 5 días hábiles', 'la ley lo exige'])(
    'ignores numbers that are not references: %s',
    (query) => {
      expect(parseReferences(query)).toEqual([]);
    },
  );
});

describe('resolveReference', () => {
  it('finds an article, a literal and a numeral of a norm', () => {
    expect(resolveReference({ document: 'LEY-87-1993', article: '12' }, catalog)).toEqual({
      status: 'found',
      targets: [{ document: 'LEY-87-1993', article: '12' }],
    });
    expect(
      resolveReference({ document: 'LEY-87-1993', article: '12', literal: 'e' }, catalog),
    ).toEqual({
      status: 'found',
      targets: [{ document: 'LEY-87-1993', article: '12', literal: 'e' }],
    });
    expect(
      resolveReference({ document: 'DEC-1083-2015', article: '2.2.21.4.9', numeral: '3' }, catalog),
    ).toEqual({
      status: 'found',
      targets: [{ document: 'DEC-1083-2015', article: '2.2.21.4.9', numeral: '3' }],
    });
  });

  it('completes a norm cited without its year when the corpus has exactly one', () => {
    expect(resolveReference({ document: 'LEY-87', article: '9' }, catalog)).toEqual({
      status: 'found',
      targets: [{ document: 'LEY-87-1993', article: '9' }],
    });
  });

  it('looks for an article without norm in every norm', () => {
    expect(resolveReference({ article: '12' }, catalog)).toEqual({
      status: 'found',
      targets: [
        { document: 'LEY-87-1993', article: '12' },
        { document: 'DEC-648-2017', article: '12' },
      ],
    });
  });

  it('scopes a reference to a norm without article to that norm', () => {
    expect(resolveReference({ document: 'DEC-1083-2015' }, catalog)).toEqual({
      status: 'found',
      targets: [],
      documents: ['DEC-1083-2015'],
    });
  });

  it('redirects an article of a modifying decree to the compiled articles it changes', () => {
    expect(resolveReference({ document: 'DEC-648-2017', article: '4' }, catalog)).toEqual({
      status: 'found',
      targets: [{ document: 'DEC-1083-2015', article: '2.2.21.1.6' }],
    });
  });

  it('answers missing when every compiled article lies outside the loaded titles', () => {
    expect(resolveReference({ document: 'DEC-648-2017', article: '1' }, catalog)).toEqual({
      status: 'missing',
      reason: { code: 'missing_article', document: 'DEC-1083-2015', article: '2.2.5.5.50' },
    });
  });

  it.each([
    [
      { document: 'LEY-80-1993', article: '12' },
      { code: 'missing_document', document: 'LEY-80-1993' },
    ],
    [
      { document: 'LEY-1474', article: '9' },
      { code: 'missing_document', document: 'LEY-1474' },
    ],
    [
      { document: 'LEY-87-1993', article: '45' },
      { code: 'missing_article', document: 'LEY-87-1993', article: '45' },
    ],
    [{ article: '45' }, { code: 'missing_article', article: '45' }],
    [
      { document: 'DEC-1083-2015', article: '2.2.5.5.50' },
      { code: 'missing_article', document: 'DEC-1083-2015', article: '2.2.5.5.50' },
    ],
    [
      { document: 'LEY-87-1993', article: '12', literal: 'z' },
      { code: 'missing_literal', document: 'LEY-87-1993', article: '12', literal: 'z' },
    ],
    [
      { document: 'DEC-1083-2015', article: '2.2.21.4.9', numeral: '9' },
      { code: 'missing_numeral', document: 'DEC-1083-2015', article: '2.2.21.4.9', numeral: '9' },
    ],
  ] as const)('answers missing for %o', (reference, reason) => {
    expect(resolveReference(reference, catalog)).toEqual({ status: 'missing', reason });
  });
});

const entityCatalog = buildReferenceCatalog([
  { document: 'LEY-87-1993', article: '12', indexable: true },
  { document: 'DEC-1083-2015', article: '2.2.21.4.9', indexable: true },
  { document: 'PR-EM-01', section: '1. OBJETIVO', indexable: true },
  {
    document: 'PR-EM-01',
    section: '5. CONTENIDO › Actividad 8 «Realizar la Reunión de Cierre»',
    indexable: true,
  },
  {
    document: 'PR-EM-01',
    section: '5. CONTENIDO › Actividad 8 «Realizar la Reunión de Cierre» (2)',
    indexable: true,
  },
  {
    document: 'EST-AUD-INT',
    section: '2. OBJETIVOS › 2.1. Objetivo del Estatuto',
    indexable: true,
  },
]);
const entityCodes = ['PR-EM-01', 'PR-EM-09', 'EST-AUD-INT'];

describe('parseReferences with the entity documents', () => {
  it.each([
    ['¿Qué dice el PR-EM-01?', { document: 'PR-EM-01' }],
    ['según el pr em 1', { document: 'PR-EM-01' }],
    ['Estatuto EST-AUD-INT', { document: 'EST-AUD-INT' }],
    [
      'actividad «Realizar la reunión de cierre» del PR-EM-01',
      { document: 'PR-EM-01', activity: 'Realizar la reunión de cierre' },
    ],
    [
      '¿Qué dice la actividad Realizar la Reunión de Cierre del PR-EM-01?',
      { document: 'PR-EM-01', activity: 'Realizar la Reunión de Cierre' },
    ],
  ])('reads %s', (query, reference) => {
    expect(parseReferences(query, entityCodes)).toEqual([reference]);
  });

  it('ignores a code the entity does not have, like a form code', () => {
    expect(parseReferences('el registro FO-EM-15 del plan', entityCodes)).toEqual([]);
  });
});

describe('resolveReference with the entity documents and the audit selection', () => {
  it('scopes a reference to an entity document to that document', () => {
    expect(resolveReference({ document: 'PR-EM-01' }, entityCatalog)).toEqual({
      status: 'found',
      targets: [],
      documents: ['PR-EM-01'],
    });
  });

  it('finds an activity by name without accents or case, every time it repeats', () => {
    expect(
      resolveReference(
        { document: 'PR-EM-01', activity: 'realizar la reunion de cierre' },
        entityCatalog,
      ),
    ).toEqual({
      status: 'found',
      targets: [
        {
          document: 'PR-EM-01',
          section: '5. CONTENIDO › Actividad 8 «Realizar la Reunión de Cierre»',
        },
        {
          document: 'PR-EM-01',
          section: '5. CONTENIDO › Actividad 8 «Realizar la Reunión de Cierre» (2)',
        },
      ],
    });
  });

  it('answers missing_section for an activity the document does not have', () => {
    expect(
      resolveReference(
        { document: 'PR-EM-01', activity: 'Elaborar el presupuesto' },
        entityCatalog,
      ),
    ).toEqual({
      status: 'missing',
      reason: { code: 'missing_section', document: 'PR-EM-01', section: 'Elaborar el presupuesto' },
    });
  });

  it('answers outside_selection for a norm of the corpus the audit did not choose', () => {
    const scope = { selection: ['DEC-1083-2015'] };

    expect(resolveReference({ document: 'LEY-87', article: '12' }, entityCatalog, scope)).toEqual({
      status: 'missing',
      reason: { code: 'outside_selection', document: 'LEY-87-1993' },
    });
    expect(resolveReference({ document: 'PR-EM-01' }, entityCatalog, scope)).toMatchObject({
      status: 'found',
    });
  });

  it('looks for an article without norm only in the chosen norms', () => {
    expect(
      resolveReference({ article: '12' }, entityCatalog, { selection: ['DEC-1083-2015'] }),
    ).toEqual({ status: 'missing', reason: { code: 'missing_article', article: '12' } });
  });

  it('answers retired, with its date, for a norm or document retired on the date', () => {
    const retired = new Map([
      ['LEY-1474-2011', '2026-11-01'],
      ['PR-EM-09', '2026-12-01'],
    ]);

    expect(
      resolveReference({ document: 'LEY-1474', article: '9' }, entityCatalog, { retired }),
    ).toEqual({
      status: 'missing',
      reason: { code: 'retired', document: 'LEY-1474-2011', retiredFrom: '2026-11-01' },
    });
    expect(resolveReference({ document: 'PR-EM-09' }, entityCatalog, { retired })).toEqual({
      status: 'missing',
      reason: { code: 'retired', document: 'PR-EM-09', retiredFrom: '2026-12-01' },
    });
  });
});

const chapter5 = 'Capítulo 5. Dominio V › 5.2. Fase 3: Ejecución';
const guideSection = (section: string) => ({
  document: 'GUIA-AUD-DAFP',
  section,
  indexable: true,
  national: true,
});
const guideCatalog = buildReferenceCatalog([
  { document: 'LEY-87-1993', article: '12', indexable: true },
  guideSection(chapter5),
  guideSection(`${chapter5} › 5.2.1. Reunión de inicio`),
  guideSection(`${chapter5} › 5.2.4. Análisis de los hallazgos`),
  guideSection(`${chapter5} › 5.2.4. Análisis de los hallazgos (2)`),
  guideSection(`${chapter5} › 5.2.4. Análisis de los hallazgos › Tabla 24. Símbolos`),
]);
const guideTargets = (...sections: string[]) =>
  sections.map((section) => ({ document: 'GUIA-AUD-DAFP', section }));

describe('parseReferences with the Guide', () => {
  it.each([
    ['numeral 5.2.4 de la Guía', { document: 'GUIA', section: '5.2.4' }],
    ['¿Qué dice la sección 3.1 de la Guía del DAFP?', { document: 'GUIA', section: '3.1' }],
    ['según la Guía de auditoría, ¿qué es el universo?', { document: 'GUIA' }],
    ['la guía del DAFP', { document: 'GUIA' }],
    ['GUIA-AUD-DAFP numeral 4.2', { document: 'GUIA-AUD-DAFP', section: '4.2' }],
  ])('reads %s', (query, reference) => {
    expect(parseReferences(query)).toEqual([reference]);
  });

  it.each([
    '¿Qué guía usar para el informe?',
    'la guía del procedimiento de auditoría interna',
    'según la Guía, el plan anual se aprueba en enero',
  ])('reads nothing from a loose "guía" in %s', (query) => {
    expect(parseReferences(query)).toEqual([]);
  });
});

describe('resolveReference with the Guide', () => {
  it('finds a numbered section with its parts, tables and subsections', () => {
    expect(resolveReference({ document: 'GUIA', section: '5.2.4' }, guideCatalog)).toEqual({
      status: 'found',
      targets: guideTargets(
        `${chapter5} › 5.2.4. Análisis de los hallazgos`,
        `${chapter5} › 5.2.4. Análisis de los hallazgos (2)`,
        `${chapter5} › 5.2.4. Análisis de los hallazgos › Tabla 24. Símbolos`,
      ),
    });
    expect(
      resolveReference({ document: 'GUIA-AUD-DAFP', section: '5.2' }, guideCatalog),
    ).toMatchObject({ status: 'found', targets: { length: 5 } });
  });

  it('answers missing_section for a numeral the Guide does not have', () => {
    expect(resolveReference({ document: 'GUIA', section: '9.9' }, guideCatalog)).toEqual({
      status: 'missing',
      reason: { code: 'missing_section', document: 'GUIA-AUD-DAFP', section: '9.9' },
    });
  });

  it('scopes the search to the Guide when it is named without number', () => {
    expect(resolveReference({ document: 'GUIA' }, guideCatalog)).toEqual({
      status: 'found',
      targets: [],
      documents: ['GUIA-AUD-DAFP'],
    });
  });

  it('is subject to the audit selection, like a national norm', () => {
    const reference = { document: 'GUIA', section: '5.2.1' };

    expect(resolveReference(reference, guideCatalog, { selection: ['LEY-87-1993'] })).toEqual({
      status: 'missing',
      reason: { code: 'outside_selection', document: 'GUIA-AUD-DAFP' },
    });
    expect(
      resolveReference(reference, guideCatalog, { selection: ['GUIA-AUD-DAFP'] }),
    ).toMatchObject({
      status: 'found',
      targets: guideTargets(`${chapter5} › 5.2.1. Reunión de inicio`),
    });
  });

  it('names the chosen guide when the corpus has more than one', () => {
    const catalog = buildReferenceCatalog([
      guideSection(chapter5),
      { ...guideSection('Capítulo 1 › 1.1. Otra'), document: 'GUIA-OTRA' },
    ]);

    expect(resolveReference({ document: 'GUIA' }, catalog, { selection: ['GUIA-OTRA'] })).toEqual({
      status: 'found',
      targets: [],
      documents: ['GUIA-OTRA'],
    });
  });

  it('answers missing_document or retired when the corpus has no Guide on the date', () => {
    const lawOnly = buildReferenceCatalog([
      { document: 'LEY-87-1993', article: '12', indexable: true },
    ]);

    expect(resolveReference({ document: 'GUIA', section: '5.2' }, lawOnly)).toEqual({
      status: 'missing',
      reason: { code: 'missing_document', document: 'GUIA-AUD-DAFP' },
    });
    expect(
      resolveReference({ document: 'GUIA' }, lawOnly, {
        retired: new Map([['GUIA-AUD-DAFP', '2026-07-01']]),
      }),
    ).toEqual({
      status: 'missing',
      reason: { code: 'retired', document: 'GUIA-AUD-DAFP', retiredFrom: '2026-07-01' },
    });
  });
});
