import type { Result } from '@app/kernel/result';
import {
  keepAnsweredThreshold,
  meetsQualityBar,
  type QueryRun,
  type ValidationMetrics,
  validationMetrics,
} from './calibration.ts';
import type { EvaluationQuery } from './query-set.ts';

export interface RetrievalSearch {
  text: string;
  asOf: string;
  k: number;
  documentCodes?: string[];
}

export type RetrievalAnswer = Omit<QueryRun, 'query'>;

// Searched with no similarity threshold, so the suite can calibrate one.
export interface RetrievalSubject {
  search(search: RetrievalSearch): Promise<Result<RetrievalAnswer, string>>;
}

export interface RetrievalProfileInfo {
  id: string;
  model: string;
  dimensions: number;
  minSimilarity: number;
}

export interface RetrievalOptions {
  profile: RetrievalProfileInfo;
  asOf: string;
  documentCodes?: string[];
  // The entity whose documents the subject searches too; only recorded in the report.
  entityId?: string;
}

export type RetrievalSuiteReport =
  | { suite: 'retrieval'; status: 'rejected'; passed: false; error: string; queryId: string }
  | {
      suite: 'retrieval';
      status: 'measured';
      passed: boolean;
      profile: RetrievalProfileInfo;
      asOf: string;
      entityId?: string;
      queryCount: number;
      validationCount: number;
      threshold: number;
      metrics: ValidationMetrics;
    };

const searchK = 5;

export async function runRetrievalSuite(
  queries: readonly EvaluationQuery[],
  subject: RetrievalSubject,
  options: RetrievalOptions,
): Promise<RetrievalSuiteReport> {
  const { profile, asOf, documentCodes, entityId } = options;
  const runs: QueryRun[] = [];
  for (const query of queries) {
    const answer = await subject.search({
      text: query.text,
      asOf,
      k: searchK,
      ...(documentCodes ? { documentCodes } : {}),
    });
    if (!answer.ok) {
      return {
        suite: 'retrieval',
        status: 'rejected',
        passed: false,
        error: answer.error,
        queryId: query.id,
      };
    }
    runs.push({ query, ...answer.value });
  }
  const threshold = keepAnsweredThreshold(runs);
  const metrics = validationMetrics(runs, threshold);
  return {
    suite: 'retrieval',
    status: 'measured',
    passed: meetsQualityBar(metrics),
    profile,
    asOf,
    ...(entityId ? { entityId } : {}),
    queryCount: runs.length,
    validationCount: runs.filter((r) => r.query.group === 'validation').length,
    threshold,
    metrics,
  };
}
