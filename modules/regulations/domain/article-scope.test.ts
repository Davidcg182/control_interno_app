import { describe, expect, it } from 'vitest';
import {
  coversArticle,
  normalizeArticlePrefixes,
  prefixesWithoutArticle,
  sameArticlePrefixes,
} from './article-scope.ts';

describe('normalizeArticlePrefixes', () => {
  it.each([
    ['nothing is the whole norm', [], []],
    ['the final dot is optional', ['2.2.5.', ' 2.2.21 '], ['2.2.5', '2.2.21']],
    ['a single article', ['2.2.5.1.1'], ['2.2.5.1.1']],
    ['an article of a law', ['5'], ['5']],
    ['repeated ones, with and without dot', ['2.2.5', '2.2.5.'], ['2.2.5']],
    ['those another one covers', ['2.2.5.1', '2.2.5', '2.2.50.1'], ['2.2.5', '2.2.50.1']],
    [
      'the order of the numbers, not of the text',
      ['12', '9', '2.10', '2.9'],
      ['2.9', '2.10', '9', '12'],
    ],
  ])('%s', (_case, items, expected) => {
    expect(normalizeArticlePrefixes(items)).toEqual({ ok: true, value: expected });
  });

  it.each([[''], ['.'], ['2..5'], ['2.2.x'], ['art. 5'], ['2.2.5..'], ['5 a 9']])(
    'refuses "%s"',
    (item) => {
      expect(normalizeArticlePrefixes(['2.2.5', item])).toEqual({
        ok: false,
        error: 'invalid_article_prefix',
      });
    },
  );
});

describe('coversArticle', () => {
  it.each([
    [['2.2.5'], '2.2.5', true],
    [['2.2.5'], '2.2.5.1.1', true],
    [['2.2.5'], '2.2.50.1', false],
    [['2.2.5.1.1'], '2.2.5.1.1', true],
    [['2.2.5.1.1'], '2.2.5.1.10', false],
    [['5'], '5', true],
    [['5'], '50', false],
    [['2.2.21', '2.2.23'], '2.2.23.1', true],
    [[], '14', true],
  ])('%j over article %s: %s', (prefixes, article, covered) => {
    expect(coversArticle(prefixes, article)).toBe(covered);
  });
});

describe('sameArticlePrefixes', () => {
  it('compares normalized scopes', () => {
    expect(sameArticlePrefixes(['2.2.5', '2.2.21'], ['2.2.5', '2.2.21'])).toBe(true);
    expect(sameArticlePrefixes([], [])).toBe(true);
    expect(sameArticlePrefixes(['2.2.5'], [])).toBe(false);
    expect(sameArticlePrefixes(['2.2.5'], ['2.2.21'])).toBe(false);
  });
});

describe('prefixesWithoutArticle', () => {
  it('names what was asked for and the norm does not have', () => {
    expect(prefixesWithoutArticle(['2.2.5', '2.2.6', '9'], ['2.2.5.1', '2.2.60', '9'])).toEqual([
      '2.2.6',
    ]);
    expect(prefixesWithoutArticle([], ['1'])).toEqual([]);
  });
});
