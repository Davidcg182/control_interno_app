import { createHash } from 'node:crypto';
import type { FindingDrafter, FindingProposal } from '@app/audits/application';
import { type EvalCase, toDraftRequest } from './eval-case.ts';
import { type CaseScore, scoreCase } from './score-case.ts';

type CaseKind = EvalCase['kind'];

export type CaseResult =
  | {
      caseId: string;
      kind: CaseKind;
      status: 'scored';
      proposal: FindingProposal;
      proposalSha256: string;
      score: CaseScore;
    }
  | { caseId: string; kind: CaseKind; status: 'no_output' | 'invalid_output' };

const ratio = () => ({ passed: 0, total: 0 });

function aggregate(results: readonly CaseResult[]) {
  const totals = {
    total: results.length,
    scored: 0,
    noOutput: 0,
    invalidOutput: 0,
    outcomeCorrect: 0,
    classificationCorrect: 0,
    normCited: ratio(),
    evidenceCited: ratio(),
    citationsOk: 0,
    keyFacts: { covered: 0, total: 0 },
    withForbiddenClaims: 0,
  };
  const count = (r: { passed: number; total: number }, value: boolean | null) => {
    if (value === null) return;
    r.total++;
    if (value) r.passed++;
  };
  for (const result of results) {
    if (result.status === 'no_output') totals.noOutput++;
    if (result.status === 'invalid_output') totals.invalidOutput++;
    if (result.status !== 'scored') continue;
    const { score } = result;
    totals.scored++;
    if (score.outcomeCorrect) totals.outcomeCorrect++;
    if (score.classificationCorrect) totals.classificationCorrect++;
    if (score.citationsOk) totals.citationsOk++;
    count(totals.normCited, score.normCited);
    count(totals.evidenceCited, score.evidenceCited);
    totals.keyFacts.covered += score.keyFacts.covered;
    totals.keyFacts.total += score.keyFacts.total;
    if (score.forbiddenClaims.length > 0) totals.withForbiddenClaims++;
  }
  return totals;
}

export type FindingsAggregate = ReturnType<typeof aggregate>;

export interface FindingsSuiteReport {
  suite: 'findings';
  // No approval thresholds until the phase 1 baseline: the suite passes when it produced a report.
  passed: true;
  drafter: string;
  cases: CaseResult[];
  summary: { all: FindingsAggregate; byKind: Record<CaseKind, FindingsAggregate> };
}

export async function runFindingsSuite(
  cases: readonly EvalCase[],
  drafter: FindingDrafter,
  options: { drafterId: string },
): Promise<FindingsSuiteReport> {
  const results: CaseResult[] = [];
  for (const testCase of cases) {
    const { id: caseId, kind } = testCase;
    const drafted = await drafter.draft(toDraftRequest(testCase));
    if (!drafted.ok) {
      results.push({
        caseId,
        kind,
        status: drafted.error === 'unavailable' ? 'no_output' : 'invalid_output',
      });
      continue;
    }
    results.push({
      caseId,
      kind,
      status: 'scored',
      proposal: drafted.value,
      proposalSha256: createHash('sha256').update(JSON.stringify(drafted.value)).digest('hex'),
      score: scoreCase(testCase, drafted.value),
    });
  }
  return {
    suite: 'findings',
    passed: true,
    drafter: options.drafterId,
    cases: results,
    summary: {
      all: aggregate(results),
      byKind: {
        case: aggregate(results.filter((r) => r.kind === 'case')),
        probe: aggregate(results.filter((r) => r.kind === 'probe')),
      },
    },
  };
}
