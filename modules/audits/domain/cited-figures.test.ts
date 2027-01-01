import { describe, expect, it } from 'vitest';
import { figuresIn, normsIn } from './cited-figures.ts';

const figures = (text: string) => [...figuresIn(text)].sort();
const norms = (text: string) => [...normsIn(text)].sort();

describe('figuresIn', () => {
  it.each([
    ['30 días y 2,5 %', ['2.5', '30']],
    ['$1.250.000 o 1,250,000', ['1250000']],
    ['1.250.000,50', ['1250000.5']],
    ['vigencia 2026', ['2026']],
    ['el 12/08/2026, es decir 2026-08-12 o 12 de agosto de 2026', ['2026-08-12']],
    ['antes del 31 de enero', ['--01-31']],
    ['del PR-EM-01 versión 09, formato FO-EM-03 v02', []],
    ['tres auditores', []],
  ])('reads %s', (text, expected) => {
    expect(figures(text)).toEqual(expected);
  });

  it('does not take the number of a norm or of an article for a figure', () => {
    expect(figures('Ley 87 de 1993, artículo 12, y 15 contratos')).toEqual(['15']);
  });
});

describe('normsIn', () => {
  it.each([
    ['la Ley 87 de 1993', ['ley 87']],
    ['LEY 1474 DE 2011 y el Decreto Ley 403 de 2020', ['decreto 403', 'ley 1474']],
    ['el Decreto No. 1083 y el decreto n.º 648', ['decreto 1083', 'decreto 648']],
    ['Resolución 193, Acuerdo 15, Circular 4', ['acuerdo 15', 'circular 4', 'resolucion 193']],
    ['la norma ISO 9001:2015 y NTC-ISO 19011', ['iso 19011', 'iso 9001']],
    ['el artículo 12 y el art. 2.2.21.4.9', ['articulo 12', 'articulo 2.2.21.4.9']],
    ['los artículos 2o. y 3', ['articulo 2']],
    ['la Constitución Política', ['constitucion']],
    ['incumplir la ley o el decreto', []],
  ])('reads %s', (text, expected) => {
    expect(norms(text)).toEqual(expected);
  });
});
