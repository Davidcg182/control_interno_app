import { err, ok, type Result } from '@app/kernel/result';

export const auditSteps = [
  'plan',
  'checklist',
  'preliminary_report',
  'auditor_evaluation',
  'final_report',
  'improvement_plan',
] as const;
export type AuditStep = (typeof auditSteps)[number];

export type AuditStepStatus = 'completed' | 'available' | 'locked';

export interface AuditStepState {
  step: AuditStep;
  status: AuditStepStatus;
}

// Steps are sequential, so how many are completed also says which ones.
export const stepsOf = (completedSteps: number): AuditStepState[] =>
  auditSteps.map((step, index) => ({ step, status: statusOf(completedSteps, index) }));

const statusOf = (completedSteps: number, index: number): AuditStepStatus => {
  if (index < completedSteps) return 'completed';
  return index === completedSteps ? 'available' : 'locked';
};

export function completeStep(
  completedSteps: number,
  step: AuditStep,
): Result<number, 'step_locked' | 'step_already_completed'> {
  const status = statusOf(completedSteps, auditSteps.indexOf(step));
  if (status === 'completed') return err('step_already_completed');
  return status === 'locked' ? err('step_locked') : ok(completedSteps + 1);
}

// The later steps were built on this one, so they have to be completed again.
export function reopenStep(
  completedSteps: number,
  step: AuditStep,
): Result<number, 'step_not_completed'> {
  const index = auditSteps.indexOf(step);
  return index < completedSteps ? ok(index) : err('step_not_completed');
}
