import { err, ok, type Result } from '@app/kernel/result';
import type { PlanCriterion } from './audit-plan.ts';
import { stepsOf } from './audit-steps.ts';

export const pdcaPhases = ['plan', 'do', 'check', 'act'] as const;
export type PdcaPhase = (typeof pdcaPhases)[number];

export const checklistLimits = { question: 1000, items: 200 } as const;

export interface ChecklistItemContent {
  readonly phase: PdcaPhase;
  readonly question: string;
  // A copy: the criteria of the plan have no id. null is a question on none of them.
  readonly criterion: PlanCriterion | null;
}

export interface ChecklistItem extends ChecklistItemContent {
  readonly id: string;
  readonly revision: number;
}

// What the audit says about its checklist: the criteria are the ones of its last plan.
export interface ChecklistState {
  readonly completedSteps: number;
  readonly criteria: readonly PlanCriterion[];
}

export const checklistStatusOf = (completedSteps: number) =>
  stepsOf(completedSteps).find(({ step }) => step === 'checklist')?.status ?? 'locked';

export const canChangeChecklist = (completedSteps: number): boolean =>
  checklistStatusOf(completedSteps) === 'available';

const sameCriterion = (a: PlanCriterion | null, b: PlanCriterion | null) =>
  a === null || b === null ? a === b : a.regulationCode === b.regulationCode && a.text === b.text;

export const isInPlan = (criterion: PlanCriterion, criteria: readonly PlanCriterion[]): boolean =>
  criteria.some((inPlan) => sameCriterion(inPlan, criterion));

const normalize = ({ phase, question, criterion }: ChecklistItemContent): ChecklistItemContent => ({
  phase,
  question: question.trim(),
  criterion,
});

export type AddItemRefusal =
  'checklist_locked' | 'question_required' | 'too_many_items' | 'criterion_not_in_plan';

export function addItem(
  sent: ChecklistItemContent,
  state: ChecklistState & { readonly itemCount: number },
): Result<ChecklistItemContent, AddItemRefusal> {
  const content = normalize(sent);
  if (!canChangeChecklist(state.completedSteps)) return err('checklist_locked');
  if (content.question === '') return err('question_required');
  if (state.itemCount >= checklistLimits.items) return err('too_many_items');
  if (content.criterion && !isInPlan(content.criterion, state.criteria)) {
    return err('criterion_not_in_plan');
  }
  return ok(content);
}

export interface ItemChange {
  readonly changed: boolean;
  readonly revision: number;
  readonly content: ChecklistItemContent;
}

export type ChangeItemRefusal =
  'checklist_locked' | 'question_required' | 'checklist_item_changed' | 'criterion_not_in_plan';

// As in the plan, saying again what is already kept is no change, whatever revision was read.
export function changeItem(
  current: ChecklistItem,
  sent: ChecklistItemContent & { readonly revision: number },
  state: ChecklistState,
): Result<ItemChange, ChangeItemRefusal> {
  const content = normalize(sent);
  const { revision } = current;
  const sameOne = sameCriterion(content.criterion, current.criterion);
  if (!canChangeChecklist(state.completedSteps)) return err('checklist_locked');
  if (content.question === '') return err('question_required');
  if (sameOne && content.phase === current.phase && content.question === current.question) {
    return ok({ changed: false, revision, content });
  }
  if (sent.revision !== revision) return err('checklist_item_changed');
  // One the plan no longer has may stay, so its question can still be corrected.
  if (content.criterion && !sameOne && !isInPlan(content.criterion, state.criteria)) {
    return err('criterion_not_in_plan');
  }
  return ok({ changed: true, revision: revision + 1, content });
}

/** The new order of a phase, with the item after another one; null puts it first. */
export function moveItem(
  ids: readonly string[],
  itemId: string,
  afterItemId: string | null,
): Result<readonly string[], 'checklist_item_changed'> {
  if (itemId === afterItemId) return ok(ids);
  const others = ids.filter((id) => id !== itemId);
  const index = afterItemId === null ? 0 : others.indexOf(afterItemId) + 1;
  if (afterItemId !== null && index === 0) return err('checklist_item_changed');
  return ok(others.toSpliced(index, 0, itemId));
}
