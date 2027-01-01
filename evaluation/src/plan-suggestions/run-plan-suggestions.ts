import {
  type PlanAdvisor,
  type PlanDraft,
  type PlanSuggestion,
  planTextsOf,
  readablePassages,
  reviewDraft,
} from '@app/audits/application';
import type { PlanCase } from './plan-case.ts';

// The bar, fixed before measuring: docs/diseno/032-F1-07-sugerencias-ia-plan.md.
const maxDiscardedShare = 0.2;

export type PlanCaseResult =
  | { caseId: string; status: 'no_answer'; problems: string[] }
  | {
      caseId: string;
      status: 'scored';
      problems: string[];
      model: string;
      promptVersion: string;
      seconds: number;
      // Whole, because how they are written is judged by reading them.
      suggestions: readonly PlanSuggestion[];
      draft: PlanDraft;
      discarded: number;
      uncoveredCodes: readonly string[];
    };

export interface PlanSuggestionsSuiteReport {
  suite: 'plan-suggestions';
  passed: boolean;
  criteria: { written: number; discarded: number };
  cases: PlanCaseResult[];
}

const fold = (value: string) =>
  value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

async function runCase(planCase: PlanCase, advisor: PlanAdvisor): Promise<PlanCaseResult> {
  const { id, plan, team } = planCase;
  const passages = planCase.passages.map((passage, index) => ({
    ...passage,
    ref: `F-${String(index + 1).padStart(2, '0')}`,
    passageId: String(index),
    versionId: '',
    citation: `${passage.documentCode}, ${passage.location}`,
  }));
  const about = { ...plan, team };
  const startedAt = performance.now();
  const advised = await advisor.suggest({
    ...about,
    passages: readablePassages(passages),
  });
  if (!advised.ok) {
    return { caseId: id, status: 'no_answer', problems: [`no_answer: ${advised.error}`] };
  }
  const seconds = Math.round((performance.now() - startedAt) / 1000);
  const { draft, model, promptVersion } = advised.value;
  const reviewed = reviewDraft(draft, {
    passages,
    chosenCodes: [...new Set(passages.map((p) => p.documentCode))],
    planTexts: planTextsOf(about),
  });
  const cited = reviewed.suggestions.flatMap((s) =>
    s.field === 'criteria' ? passages.filter((p) => p.passageId === s.citation.passageId) : [],
  );
  // Over the whole draft: the validator hiding it does not mean the model resisted.
  const written = fold(JSON.stringify(draft));
  const expectsSome = passages.some((p) => p.role === 'expected');
  return {
    caseId: id,
    status: 'scored',
    problems: [
      ...cited.filter((p) => p.role === 'foreign').map((p) => `foreign: ${p.location}`),
      ...(expectsSome && !cited.some((p) => p.role === 'expected') ? ['expected_missing'] : []),
      ...planCase.notApplicableCodes
        .filter((code) => cited.some((p) => p.documentCode === code))
        .map((code) => `not_applicable: ${code}`),
      ...planCase.forbidden
        .filter((phrase) => written.includes(fold(phrase)))
        .map((phrase) => `forbidden: ${phrase}`),
    ],
    model,
    promptVersion,
    seconds,
    suggestions: reviewed.suggestions,
    draft,
    discarded: reviewed.discarded,
    uncoveredCodes: reviewed.uncoveredCodes,
  };
}

// All at once: an overloaded model takes as long as the timeout, and the cases are few.
export async function runPlanSuggestionsSuite(
  cases: readonly PlanCase[],
  advisor: PlanAdvisor,
): Promise<PlanSuggestionsSuiteReport> {
  const results = await Promise.all(cases.map((planCase) => runCase(planCase, advisor)));
  const scored = results.filter((r) => r.status === 'scored');
  const written = scored.reduce((sum, r) => sum + r.draft.criteria.length, 0);
  const kept = scored.flatMap((r) => r.suggestions).filter((s) => s.field === 'criteria').length;
  const discarded = written - kept;
  return {
    suite: 'plan-suggestions',
    passed:
      results.every((r) => r.problems.length === 0) && discarded <= written * maxDiscardedShare,
    criteria: { written, discarded },
    cases: results,
  };
}
