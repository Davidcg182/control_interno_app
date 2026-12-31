import { describe, expect, it } from 'vitest';
import { auditSteps, completeStep, reopenStep, stepsOf } from './audit-steps.ts';

const allProgress = [0, 1, 2, 3, 4, 5, 6];
const everyCase = allProgress.flatMap((completed) =>
  auditSteps.map((step, index) => ({ completed, step, index })),
);

describe('audit steps', () => {
  it('follow the order of the audit flow', () => {
    expect(auditSteps).toEqual([
      'plan',
      'checklist',
      'preliminary_report',
      'auditor_evaluation',
      'final_report',
      'improvement_plan',
    ]);
  });

  it.each([
    [0, 'available locked locked locked locked locked'],
    [1, 'completed available locked locked locked locked'],
    [2, 'completed completed available locked locked locked'],
    [3, 'completed completed completed available locked locked'],
    [4, 'completed completed completed completed available locked'],
    [5, 'completed completed completed completed completed available'],
    [6, 'completed completed completed completed completed completed'],
  ])('with %i completed are %s', (completed, statuses) => {
    const steps = stepsOf(completed);

    expect(steps.map((s) => s.step)).toEqual([...auditSteps]);
    expect(steps.map((s) => s.status).join(' ')).toBe(statuses);
  });

  it.each(everyCase)('completing $step with $completed completed', ({ completed, step, index }) => {
    const expected =
      index === completed
        ? { ok: true, value: completed + 1 }
        : { ok: false, error: index < completed ? 'step_already_completed' : 'step_locked' };

    expect(completeStep(completed, step)).toEqual(expected);
  });

  it.each(everyCase)('reopening $step with $completed completed', ({ completed, step, index }) => {
    const expected =
      index < completed ? { ok: true, value: index } : { ok: false, error: 'step_not_completed' };

    expect(reopenStep(completed, step)).toEqual(expected);
  });
});
