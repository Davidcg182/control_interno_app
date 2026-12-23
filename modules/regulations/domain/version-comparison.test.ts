import { describe, expect, it } from 'vitest';
import type { CorpusLocator } from './citation.ts';
import { compareVersions } from './version-comparison.ts';

const chunk = (locator: CorpusLocator, body: string) => ({ locator, body });
const article = (number: string, body: string, mark: { literal?: string; numeral?: string } = {}) =>
  chunk({ kind: 'article', article: number, ...mark }, body);
const section = (path: string, body: string, pages: number[]) =>
  chunk({ kind: 'document_section', path, pages }, body);

describe('compareVersions', () => {
  it('tells new, changed, removed and equal articles apart, with their text before and after', () => {
    const base = [article('1', 'Uno'), article('2', 'Dos'), article('3', 'Tres')];
    const candidate = [article('1', 'Uno'), article('2', 'Dos nuevo'), article('4', 'Cuatro')];

    expect(compareVersions(base, candidate)).toEqual([
      { unit: { kind: 'article', article: '1' }, change: 'same', before: 'Uno', after: 'Uno' },
      {
        unit: { kind: 'article', article: '2' },
        change: 'changed',
        before: 'Dos',
        after: 'Dos nuevo',
      },
      { unit: { kind: 'article', article: '4' }, change: 'added', after: 'Cuatro' },
      { unit: { kind: 'article', article: '3' }, change: 'removed', before: 'Tres' },
    ]);
  });

  it('reads an article whole: a literal added inside it changes the article', () => {
    const base = [article('12', 'Funciones:'), article('12', 'a) Planear;', { literal: 'a' })];
    const candidate = [...base, article('12', 'b) Verificar;', { literal: 'b' })];

    expect(compareVersions(base, candidate)).toEqual([
      {
        unit: { kind: 'article', article: '12' },
        change: 'changed',
        before: 'Funciones:\na) Planear;',
        after: 'Funciones:\na) Planear;\nb) Verificar;',
      },
    ]);
  });

  it('keeps the text a decree writes into another norm inside the article that writes it', () => {
    const chunks = [
      article('4', 'Modifícase el artículo 2.2.21.1.6:'),
      chunk(
        {
          kind: 'article',
          article: '4',
          compiledArticle: '2.2.21.1.6',
          compiledIn: 'DEC-1083-2015',
        },
        'Texto compilado',
      ),
    ];

    expect(compareVersions([], chunks)).toEqual([
      {
        unit: { kind: 'article', article: '4' },
        change: 'added',
        after: 'Modifícase el artículo 2.2.21.1.6:\nTexto compilado',
      },
    ]);
  });

  it('joins the chunks of one guide section and ignores a change of pages alone', () => {
    const base = [section('5.2', 'Parte 1', [97]), section('5.2', 'Parte 2', [98])];
    const candidate = [section('5.2', 'Parte 1', [99]), section('5.2', 'Parte 2', [100, 101])];

    expect(compareVersions(base, candidate)).toEqual([
      {
        unit: { kind: 'document_section', path: '5.2' },
        change: 'same',
        before: 'Parte 1\nParte 2',
        after: 'Parte 1\nParte 2',
      },
    ]);
  });

  it('does not count a change of order alone', () => {
    const base = [article('1', 'Uno'), article('2', 'Dos')];

    expect(compareVersions(base, [...base].reverse()).map((u) => u.change)).toEqual([
      'same',
      'same',
    ]);
  });

  it('compares the preamble and the closing apart from the articles', () => {
    const base = [chunk({ kind: 'section', section: 'preamble' }, 'El Congreso')];
    const candidate = [chunk({ kind: 'section', section: 'closing' }, 'Publíquese')];

    expect(compareVersions(base, candidate)).toEqual([
      { unit: { kind: 'section', section: 'closing' }, change: 'added', after: 'Publíquese' },
      { unit: { kind: 'section', section: 'preamble' }, change: 'removed', before: 'El Congreso' },
    ]);
  });

  it('takes everything as new without a base', () => {
    expect(compareVersions([], [article('1', 'Uno'), article('2', 'Dos')])).toEqual([
      { unit: { kind: 'article', article: '1' }, change: 'added', after: 'Uno' },
      { unit: { kind: 'article', article: '2' }, change: 'added', after: 'Dos' },
    ]);
  });
});
