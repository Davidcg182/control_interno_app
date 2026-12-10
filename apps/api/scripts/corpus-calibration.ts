import type { Locator } from '@app/regulations/application';
import { z } from 'zod';

// Pure calibration logic of `pnpm regulations:calibrate`; the command runs the searches.
// Method and quality bar from S0-03: docs/diseno/011-S0-03-rag-citas.md.

const expectedCitationSchema = z.strictObject({
  document: z.string().min(1),
  article: z.string().min(1),
  literal: z.string().optional(),
  numeral: z.string().optional(),
});

const evaluationQuerySchema = z
  .strictObject({
    id: z.string().min(1),
    type: z.enum(['exact', 'semantic', 'no-answer']),
    group: z.enum(['calibration', 'validation']),
    text: z.string().min(1),
    expected: z.array(expectedCitationSchema),
    reason: z.string().min(1),
  })
  .refine((q) => (q.type === 'no-answer') === (q.expected.length === 0), {
    error: 'a no-answer query expects nothing; any other expects at least one citation',
  });

export type EvaluationQuery = z.infer<typeof evaluationQuerySchema>;
type ExpectedCitation = z.infer<typeof expectedCitationSchema>;

const querySetSchema = z
  .array(evaluationQuerySchema)
  .refine((queries) => new Set(queries.map((q) => q.id)).size === queries.length, {
    error: 'query ids must be unique',
  });

export function parseQuerySet(
  input: unknown,
): { ok: true; value: EvaluationQuery[] } | { ok: false; issues: string[] } {
  const parsed = querySetSchema.safeParse(input);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) };
}

export interface QueryRun {
  query: EvaluationQuery;
  // Searched with no threshold: no_source here only comes from the reference reader.
  outcome: 'source' | 'no_source';
  viaReference: boolean;
  bestSimilarity: number | null;
  hits: { documentCode: string; locator: Locator }[];
}

function hits(hit: QueryRun['hits'][number], expected: ExpectedCitation): boolean {
  const { locator } = hit;
  if (hit.documentCode !== expected.document || locator.kind !== 'article') return false;
  if (locator.article !== expected.article) return false;
  if (expected.literal && locator.literal !== expected.literal) return false;
  return !expected.numeral || locator.numeral === expected.numeral;
}

const answeredAt = (run: QueryRun, threshold: number) =>
  run.outcome === 'source' &&
  (run.viaReference || (run.bestSimilarity !== null && run.bestSimilarity >= threshold));

const firstHit = (run: QueryRun) =>
  run.hits.findIndex((hit) => run.query.expected.some((e) => hits(hit, e))) + 1;

const settledByVector = (run: QueryRun) => run.outcome === 'source' && !run.viaReference;

// "Not inventing wins" (S0-03): the highest threshold that still answers every calibration query
// with an answer that the reference reader did not settle.
export function keepAnsweredThreshold(runs: readonly QueryRun[]): number {
  const answered = runs.filter(
    (r) => r.query.group === 'calibration' && r.query.type !== 'no-answer' && settledByVector(r),
  );
  const lowest = Math.min(...answered.map((r) => r.bestSimilarity ?? 1));
  return Math.floor((lowest - 0.002) * 1000) / 1000;
}

const rate = (passed: number, total: number) =>
  total === 0 ? 0 : Math.round((1000 * passed) / total) / 10;

function score(runs: readonly QueryRun[], passes: (run: QueryRun) => boolean) {
  const misses = runs.filter((r) => !passes(r)).map((r) => r.query.id);
  const passed = runs.length - misses.length;
  return { total: runs.length, passed, rate: rate(passed, runs.length), misses };
}

export type ValidationMetrics = ReturnType<typeof validationMetrics>;

export function validationMetrics(runs: readonly QueryRun[], threshold: number) {
  const validation = runs.filter((r) => r.query.group === 'validation');
  const ofType = (type: EvaluationQuery['type']) => validation.filter((r) => r.query.type === type);
  const similarities = (list: QueryRun[]) =>
    list
      .filter(settledByVector)
      .flatMap((r) => (r.bestSimilarity === null ? [] : [r.bestSimilarity]));
  const answered = validation.filter(
    (r) => r.query.type !== 'no-answer' && answeredAt(r, threshold),
  );
  return {
    exact: score(ofType('exact'), (r) => answeredAt(r, threshold) && firstHit(r) === 1),
    semantic: score(ofType('semantic'), (r) => {
      const at = firstHit(r);
      return answeredAt(r, threshold) && at >= 1 && at <= 5;
    }),
    noAnswer: score(ofType('no-answer'), (r) => !answeredAt(r, threshold)),
    closestNoAnswer: Math.max(...similarities(ofType('no-answer'))),
    weakestAnswered: Math.min(...similarities(answered)),
  };
}

// CA10, fixed before measuring (S0-03): exact first place 100 %, semantic recall@5 ≥ 90 %,
// no-answer rejected 100 %.
export const meetsQualityBar = (m: ValidationMetrics) =>
  m.exact.rate === 100 && m.semantic.rate >= 90 && m.noAnswer.rate === 100;
