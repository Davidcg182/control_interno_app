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
