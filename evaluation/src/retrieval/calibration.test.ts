import { describe, expect, it } from 'vitest';
import {
  keepAnsweredThreshold,
  meetsQualityBar,
  type QueryRun,
  validationMetrics,
} from './calibration.ts';
import { type EvaluationQuery, parseQuerySet } from './query-set.ts';

const article = (
  document: string,
  n: string,
  extra: { literal?: string; numeral?: string } = {},
) => ({
  documentCode: document,
  locator: { kind: 'article' as const, article: n, ...extra },
});

function query(
  id: string,
  type: EvaluationQuery['type'],
  group: EvaluationQuery['group'],
  expected: EvaluationQuery['expected'] = [],
): EvaluationQuery {
  return { id, type, group, text: `consulta ${id}`, expected, reason: 'prueba' };
}

const run = (q: EvaluationQuery, overrides: Partial<QueryRun> = {}): QueryRun => ({
  query: q,
  outcome: 'source',
  viaReference: false,
  bestSimilarity: 0.8,
  hits: [],
  ...overrides,
});

const ley12 = [{ document: 'LEY-87-1993', article: '12' }];
const ley12e = [{ document: 'LEY-87-1993', article: '12', literal: 'e' }];

describe('corpus calibration', () => {
  it('takes the highest threshold that keeps every calibration query with an answer', () => {
    const runs = [
      run(query('S1', 'semantic', 'calibration', ley12), { bestSimilarity: 0.812 }),
      run(query('S2', 'semantic', 'calibration', ley12), { bestSimilarity: 0.7613 }),
      // Settled by the reference reader: its similarity does not bound the threshold.
      run(query('E1', 'exact', 'calibration', ley12), { bestSimilarity: 0.61, viaReference: true }),
      run(query('N1', 'no-answer', 'calibration'), { bestSimilarity: 0.79 }),
      run(query('S3', 'semantic', 'validation', ley12), { bestSimilarity: 0.5 }),
    ];

    expect(keepAnsweredThreshold(runs)).toBe(0.759);
  });

  it('measures exact first place, semantic recall@5 and rejected no-answer queries on validation only', () => {
    const threshold = 0.75;
    const runs = [
      run(query('E1', 'exact', 'validation', ley12e), {
        viaReference: true,
        bestSimilarity: 0.6,
        hits: [article('LEY-87-1993', '12', { literal: 'e' })],
      }),
      // Found, but second: an exact query must be first.
      run(query('E2', 'exact', 'validation', ley12e), {
        hits: [
          article('LEY-87-1993', '12', { literal: 'f' }),
          article('LEY-87-1993', '12', { literal: 'e' }),
        ],
      }),
      // An article without literal is hit by any of its chunks.
      run(query('S1', 'semantic', 'validation', ley12), {
        hits: [
          ...['1', '2', '3', '4'].map((n) => article('LEY-87-1993', n)),
          article('LEY-87-1993', '12', { literal: 'a' }),
        ],
      }),
      run(query('S2', 'semantic', 'validation', ley12), {
        bestSimilarity: 0.74,
        hits: [article('LEY-87-1993', '12')],
      }),
      run(query('N1', 'no-answer', 'validation'), {
        bestSimilarity: 0.749,
        hits: [article('LEY-87-1993', '1')],
      }),
      run(query('N2', 'no-answer', 'validation'), { outcome: 'no_source', bestSimilarity: null }),
      run(query('N3', 'no-answer', 'validation'), { bestSimilarity: 0.751 }),
      run(query('X', 'exact', 'calibration', ley12), { hits: [] }),
    ];

    const metrics = validationMetrics(runs, threshold);

    expect(metrics).toEqual({
      exact: { total: 2, passed: 1, rate: 50, misses: ['E2'] },
      semantic: { total: 2, passed: 1, rate: 50, misses: ['S2'] },
      noAnswer: { total: 3, passed: 2, rate: 66.7, misses: ['N3'] },
      closestNoAnswer: 0.751,
      weakestAnswered: 0.8,
    });
    expect(meetsQualityBar(metrics)).toBe(false);
    expect(
      meetsQualityBar({
        ...metrics,
        exact: { ...metrics.exact, rate: 100 },
        semantic: { ...metrics.semantic, rate: 90 },
        noAnswer: { ...metrics.noAnswer, rate: 100 },
      }),
    ).toBe(true);
  });

  it('accepts a well-formed query set and rejects one with duplicate ids or no expected citation', () => {
    const valid = [
      query('E1', 'exact', 'calibration', ley12),
      query('N1', 'no-answer', 'validation'),
    ];

    expect(parseQuerySet(valid)).toEqual({ ok: true, value: valid });
    expect(parseQuerySet([...valid, valid[0]]).ok).toBe(false);
    expect(parseQuerySet([query('E1', 'exact', 'calibration')]).ok).toBe(false);
    expect(parseQuerySet([{ ...valid[1], expected: ley12 }]).ok).toBe(false);
  });

  it('scores a section of an entity document, matched by the start of its path', () => {
    const section = (path: string) => ({
      documentCode: 'PR-EM-01',
      locator: { kind: 'document_section' as const, path, pages: [8] },
    });
    const cierre = [{ document: 'PR-EM-01', section: '5. CONTENIDO › Actividad 8' }];
    const runs = [
      run(query('S1', 'semantic', 'validation', cierre), {
        hits: [
          section('1. OBJETIVO'),
          section('5. CONTENIDO › Actividad 8 «Realizar la Reunión de Cierre»'),
        ],
      }),
      run(query('S2', 'semantic', 'validation', cierre), {
        hits: [section('5. CONTENIDO › Actividad 80 «Otra»'), section('5. CONTENIDO')],
      }),
      run(query('S3', 'semantic', 'validation', cierre), { hits: [article('PR-EM-01', '8')] }),
    ];

    expect(validationMetrics(runs, 0.5).semantic).toMatchObject({
      passed: 1,
      misses: ['S2', 'S3'],
    });
    expect(parseQuerySet([query('S1', 'semantic', 'calibration', cierre)]).ok).toBe(true);
    expect(
      parseQuerySet([
        query('S1', 'semantic', 'calibration', [{ document: 'PR-EM-01', section: '' }]),
      ]).ok,
    ).toBe(false);
  });
});
