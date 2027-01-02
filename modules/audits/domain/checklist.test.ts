import { describe, expect, it } from 'vitest';
import type { PlanCriterion } from './audit-plan.ts';
import {
  addItem,
  canChangeChecklist,
  changeItem,
  checklistLimits,
  type ChecklistItem,
  isInPlan,
  moveItem,
} from './checklist.ts';

const article2: PlanCriterion = { regulationCode: 'LEY-87-1993', text: 'Artículo 2' };
const manual: PlanCriterion = { regulationCode: null, text: 'Manual interno' };
const wholeNorm: PlanCriterion = { regulationCode: 'LEY-87-1993', text: '' };
const retired: PlanCriterion = { regulationCode: 'LEY-87-1993', text: 'Artículo 3' };
const open = { completedSteps: 1, criteria: [article2, manual, wholeNorm] };
const paused = { ...open, completedSteps: 0 };
const content = { phase: 'plan', question: '¿Hay manual?', criterion: article2 } as const;
const kept: ChecklistItem = { ...content, id: 'a', revision: 3 };

describe('when the checklist can change', () => {
  it.each([
    [0, false],
    [1, true],
    [2, false],
    [6, false],
  ])('with %i steps completed: %s', (completedSteps, expected) => {
    expect(canChangeChecklist(completedSteps)).toBe(expected);
  });
});

describe('a criterion of the plan', () => {
  it.each([
    ['the same one', { ...article2 }, true],
    ['one that is in no norm', { ...manual }, true],
    ['a norm without a text', { ...wholeNorm }, true],
    ['one whose text was edited', { ...article2, text: 'Artículo 2.' }, false],
    ['the same text in no norm', { ...article2, regulationCode: null }, false],
  ])('is found by norm and text: %s', (_case, criterion, expected) => {
    expect(isInPlan(criterion, open.criteria)).toBe(expected);
  });
});

describe('adding a question', () => {
  const add = (sent: object = {}, state: object = {}) =>
    addItem({ ...content, ...sent }, { ...open, itemCount: 0, ...state });

  it('keeps it without the blanks around it, with a criterion or none', () => {
    expect(add({ question: '  ¿Hay manual?\n' })).toEqual({ ok: true, value: content });
    expect(add({ criterion: null })).toMatchObject({ ok: true, value: { criterion: null } });
  });

  it('refuses in this order: paused, no question, too many, criterion not in the plan', () => {
    const everything = { question: ' ', criterion: retired };
    const full = { itemCount: checklistLimits.items };

    expect(add(everything, { ...paused, ...full })).toMatchObject({ error: 'checklist_locked' });
    expect(add(everything, full)).toMatchObject({ error: 'question_required' });
    expect(add({ criterion: retired }, full)).toMatchObject({ error: 'too_many_items' });
    expect(add({ criterion: retired })).toMatchObject({ error: 'criterion_not_in_plan' });
    expect(add({}, { itemCount: checklistLimits.items - 1 }).ok).toBe(true);
  });
});

describe('changing a question', () => {
  const change = (sent: object, { item = kept, state = open } = {}) =>
    changeItem(item, { ...content, revision: 3, ...sent }, state);

  it('takes what was sent and counts one more revision', () => {
    expect(change({ question: ' ¿Está vigente? ', phase: 'do', criterion: manual })).toEqual({
      ok: true,
      value: {
        changed: true,
        revision: 4,
        content: { phase: 'do', question: '¿Está vigente?', criterion: manual },
      },
    });
  });

  it('is no change to say again what is kept, whatever revision was read', () => {
    expect(change({ revision: 2, question: ' ¿Hay manual? ' })).toEqual({
      ok: true,
      value: { changed: false, revision: 3, content },
    });
  });

  it('keeps a criterion the plan no longer has, but does not take another like it', () => {
    const item = { ...kept, criterion: retired };

    expect(change({ criterion: retired, question: 'Otra' }, { item }).ok).toBe(true);
    expect(change({ criterion: null }, { item }).ok).toBe(true);
    expect(change({ criterion: retired })).toMatchObject({ error: 'criterion_not_in_plan' });
  });

  it('refuses in this order: paused, no question, another revision, criterion', () => {
    const wrong = { revision: 2, question: 'Otra', criterion: retired };

    expect(change({}, { state: paused })).toMatchObject({ error: 'checklist_locked' });
    expect(change({ ...wrong, question: ' ' })).toMatchObject({ error: 'question_required' });
    expect(change(wrong)).toMatchObject({ error: 'checklist_item_changed' });
    expect(change({ ...wrong, revision: 3 })).toMatchObject({ error: 'criterion_not_in_plan' });
  });
});

describe('moving a question within its phase', () => {
  const abcd = ['a', 'b', 'c', 'd'];

  it.each([
    ['to the beginning', 'c', null, 'c a b d'],
    ['to the middle', 'a', 'c', 'b c a d'],
    ['to the end', 'a', 'd', 'b c d a'],
    ['backwards', 'd', 'a', 'a d b c'],
    ['where it already is', 'b', 'a', 'a b c d'],
    ['after itself', 'b', 'b', 'a b c d'],
  ])('%s', (_case, item, after, expected) => {
    expect(moveItem(abcd, item, after)).toEqual({ ok: true, value: expected.split(' ') });
  });

  it('is refused when the one before it is no longer there', () => {
    expect(moveItem(abcd, 'a', 'z')).toEqual({
      ok: false,
      error: 'checklist_item_changed',
    });
  });
});
