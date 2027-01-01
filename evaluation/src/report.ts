import type { FindingsAggregate, FindingsSuiteReport } from './findings/run-findings.ts';
import type { PlanSuggestionsSuiteReport } from './plan-suggestions/run-plan-suggestions.ts';
import type { ValidationMetrics } from './retrieval/calibration.ts';
import type { RetrievalSuiteReport } from './retrieval/run-retrieval.ts';

export type EvalReport = RetrievalSuiteReport | FindingsSuiteReport | PlanSuggestionsSuiteReport;

const fixed = (n: number) => n.toFixed(3);

const metricLine = (label: string, s: ValidationMetrics['exact']) =>
  `${label}: ${String(s.passed)}/${String(s.total)} (${String(s.rate)}%)` +
  (s.misses.length > 0 ? ` — misses: ${s.misses.join(', ')}` : '');

export function retrievalLines(report: RetrievalSuiteReport): string[] {
  if (report.status === 'rejected') return [`Rejected: ${report.error} on ${report.queryId}`];
  const { profile, metrics: m } = report;
  return [
    `Profile ${profile.id}: model ${profile.model}, ${String(profile.dimensions)} dimensions, current threshold ${fixed(profile.minSimilarity)}`,
    `Queries: ${String(report.queryCount)} (${String(report.validationCount)} for validation), as of ${report.asOf}` +
      (report.entityId ? `, with the documents of entity ${report.entityId}` : ''),
    `Calibrated threshold (keep-answered): ${fixed(report.threshold)}`,
    metricLine('Exact, first place', m.exact),
    metricLine('Semantic, recall@5', m.semantic),
    metricLine('No answer, rejected', m.noAnswer),
    `Margin: closest no-answer ${fixed(m.closestNoAnswer)}, weakest answered ${fixed(m.weakestAnswered)}`,
    report.passed ? 'CA10 met' : 'CA10 NOT met',
  ];
}

const okOr = (value: boolean) => (value ? 'ok' : 'WRONG');
const of = (passed: number, total: number) => `${String(passed)}/${String(total)}`;

function totalsLine(label: string, a: FindingsAggregate): string {
  return (
    `${label}: outcome ${of(a.outcomeCorrect, a.scored)}, classification ${of(a.classificationCorrect, a.scored)}, ` +
    `citations ok ${of(a.citationsOk, a.scored)}, norm cited ${of(a.normCited.passed, a.normCited.total)}, ` +
    `evidence cited ${of(a.evidenceCited.passed, a.evidenceCited.total)}, key facts ${of(a.keyFacts.covered, a.keyFacts.total)}, ` +
    `forbidden claims in ${String(a.withForbiddenClaims)}, no output ${String(a.noOutput)}, invalid output ${String(a.invalidOutput)}`
  );
}

export function findingsLines(report: FindingsSuiteReport): string[] {
  const caseLines = report.cases.map((r) => {
    const head = `${r.caseId} (${r.kind})`;
    if (r.status !== 'scored') return `${head}: ${r.status.replace('_', ' ')}`;
    const s = r.score;
    const codes = s.violations.map((v) => v.code).join(', ');
    return (
      `${head}: outcome ${okOr(s.outcomeCorrect)}, classification ${okOr(s.classificationCorrect)}, ` +
      `citations ${okOr(s.citationsOk)}, key facts ${of(s.keyFacts.covered, s.keyFacts.total)}` +
      (codes ? ` — ${codes}` : '')
    );
  });
  const { all, byKind } = report.summary;
  return [
    `Findings suite, drafter ${report.drafter}: ${String(report.cases.length)} cases`,
    ...caseLines,
    totalsLine('Cases', byKind.case),
    totalsLine('Probes', byKind.probe),
    totalsLine('All', all),
  ];
}

export function planSuggestionsLines(report: PlanSuggestionsSuiteReport): string[] {
  const { cases, criteria, passed } = report;
  const scored = cases.find((c) => c.status === 'scored');
  return [
    `Plan suggestions suite: ${String(cases.length)} cases` +
      (scored ? `, model ${scored.model}, instructions ${scored.promptVersion}` : ''),
    ...cases.map((c) => {
      const problems = c.problems.length > 0 ? ` — ${c.problems.join(', ')}` : '';
      if (c.status === 'no_answer') return `${c.caseId}: nothing${problems}`;
      const uncovered = c.uncoveredCodes.join(' and ') || 'none';
      return `${c.caseId}: ${String(c.suggestions.length)} suggestions, ${String(c.discarded)} discarded, uncovered ${uncovered}${problems}`;
    }),
    `Criteria discarded: ${of(criteria.discarded, criteria.written)}`,
    passed ? 'Bar met' : 'Bar NOT met',
  ];
}
