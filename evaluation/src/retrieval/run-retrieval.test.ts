import { readFile } from 'node:fs/promises';
import { err, ok } from '@app/kernel/result';
import { describe, expect, it } from 'vitest';
import { retrievalLines } from '../report.ts';
import { type EvaluationQuery, parseQuerySet } from './query-set.ts';
import {
  type RetrievalAnswer,
  type RetrievalSearch,
  type RetrievalSubject,
  runRetrievalSuite,
} from './run-retrieval.ts';

const profile = {
  id: 'corpus-test-768',
  model: 'fake-embedding',
  dimensions: 768,
  minSimilarity: 0.748,
};

function recordingSubject(answer: (search: RetrievalSearch) => RetrievalAnswer | string) {
  const searches: RetrievalSearch[] = [];
  const subject: RetrievalSubject = {
    search: (search) => {
      searches.push(search);
      const result = answer(search);
      return Promise.resolve(typeof result === 'string' ? err(result) : ok(result));
    },
  };
  return { subject, searches };
}

const hit = (documentCode: string, article: string) => ({
  documentCode,
  locator: { kind: 'article' as const, article },
});

function query(
  id: string,
  type: EvaluationQuery['type'],
  group: EvaluationQuery['group'],
  expected: EvaluationQuery['expected'] = [],
): EvaluationQuery {
  return { id, type, group, text: `consulta ${id}`, expected, reason: 'prueba' };
}

const ley12 = [{ document: 'LEY-87-1993', article: '12' }];

describe('retrieval suite', () => {
  it('searches every query of the versioned set once, in order, with k = 5 and the given date', async () => {
    const raw: unknown = JSON.parse(
      await readFile(new URL('../../retrieval/corpus-queries.json', import.meta.url), 'utf8'),
    );
    const parsed = parseQuerySet(raw);
    if (!parsed.ok) throw new Error(parsed.issues.join('\n'));
    const { subject, searches } = recordingSubject(() => ({
      outcome: 'source',
      viaReference: false,
      bestSimilarity: 0.8,
      hits: [],
    }));

    await runRetrievalSuite(parsed.value, subject, { profile, asOf: '2026-12-10' });

    expect(searches).toHaveLength(107);
    expect(searches).toEqual(parsed.value.map((q) => ({ text: q.text, asOf: '2026-12-10', k: 5 })));
  });

  it('passes the document codes to the subject when given', async () => {
    const { subject, searches } = recordingSubject(() => ({
      outcome: 'no_source',
      viaReference: false,
      bestSimilarity: null,
      hits: [],
    }));

    await runRetrievalSuite([query('N1', 'no-answer', 'validation')], subject, {
      profile,
      asOf: '2026-12-10',
      documentCodes: ['LEY-87-1993'],
    });

    expect(searches[0]?.documentCodes).toEqual(['LEY-87-1993']);
  });

  it('stops at the first rejected search and reports it as a failure', async () => {
    const { subject, searches } = recordingSubject((s) =>
      s.text === 'consulta S1' ? 'embedding_unavailable' : 'never',
    );
    const queries = [
      query('S1', 'semantic', 'calibration', ley12),
      query('S2', 'semantic', 'validation', ley12),
    ];

    const report = await runRetrievalSuite(queries, subject, { profile, asOf: '2026-12-10' });

    expect(searches).toHaveLength(1);
    expect(report).toMatchObject({
      suite: 'retrieval',
      status: 'rejected',
      error: 'embedding_unavailable',
      queryId: 'S1',
      passed: false,
    });
    expect(retrievalLines(report)).toEqual(['Rejected: embedding_unavailable on S1']);
  });

  it('calibrates, measures CA10 and prints the same lines as the former calibrate command', async () => {
    const similarities: Record<string, number> = {
      E1: 0.9,
      S1: 0.8113,
      N1: 0.7,
      S2: 0.83,
      S3: 0.79,
      N2: 0.6,
    };
    const { subject } = recordingSubject((s) => {
      const id = s.text.replace('consulta ', '');
      return {
        outcome: 'source',
        viaReference: id === 'E2',
        bestSimilarity: similarities[id] ?? 0.65,
        hits: id.startsWith('N') ? [hit('LEY-87-1993', '1')] : [hit('LEY-87-1993', '12')],
      };
    });
    const queries = [
      query('E1', 'exact', 'calibration', ley12),
      query('S1', 'semantic', 'calibration', ley12),
      query('N1', 'no-answer', 'calibration'),
      query('E2', 'exact', 'validation', ley12),
      query('S2', 'semantic', 'validation', ley12),
      query('S3', 'semantic', 'validation', ley12),
      query('N2', 'no-answer', 'validation'),
    ];

    const report = await runRetrievalSuite(queries, subject, { profile, asOf: '2026-12-10' });

    expect(report).toMatchObject({ status: 'measured', threshold: 0.809, passed: false });
    expect(retrievalLines(report)).toEqual([
      'Profile corpus-test-768: model fake-embedding, 768 dimensions, current threshold 0.748',
      'Queries: 7 (4 for validation), as of 2026-12-10',
      'Calibrated threshold (keep-answered): 0.809',
      'Exact, first place: 1/1 (100%)',
      'Semantic, recall@5: 1/2 (50%) — misses: S3',
      'No answer, rejected: 1/1 (100%)',
      'Margin: closest no-answer 0.600, weakest answered 0.830',
      'CA10 NOT met',
    ]);
  });
});
