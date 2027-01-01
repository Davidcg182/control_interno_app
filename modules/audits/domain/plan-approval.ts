import { err, ok, type Result } from '@app/kernel/result';
import {
  agendaFields,
  type AuditPlanContent,
  type AuditPlanTextField,
  emptyAuditPlan,
  isPlanApproved,
  type PlanInForce,
} from './audit-plan.ts';
import { completeStep, reopenStep } from './audit-steps.ts';
import { type PlanSigner, planSigners } from './drawn-signature.ts';

// The boxes of the form somebody fills, in its order. The observations may stay blank, and the
// norms of the audit are enough as documents of reference.
const requiredBoxes = [
  'startDate',
  'endDate',
  'auditNumber',
  'objective',
  'auditedArea',
  'auditedProcess',
  'processOwner',
  'otherNotified',
  'scope',
  'resources',
  'risksAndOpportunities',
  'criteria',
  'referenceDocuments',
  'methodology',
  'openingDate',
  'openingTime',
  'openingPlace',
  'closingDate',
  'closingTime',
  'closingPlace',
  'agenda',
] as const satisfies readonly (AuditPlanTextField | 'criteria' | 'referenceDocuments' | 'agenda')[];

/** The paths of the empty boxes, such as `agenda.0.place`. */
export function missingForApproval(
  content: AuditPlanContent,
  chosenCodes: readonly string[],
): string[] {
  const emptyIn = (box: (typeof requiredBoxes)[number]): string[] => {
    const whenEmpty = (empty: boolean) => (empty ? [box] : []);
    if (box === 'criteria') return whenEmpty(content.criteria.length === 0);
    if (box === 'referenceDocuments') return whenEmpty(chosenCodes.length === 0);
    if (box !== 'agenda') return whenEmpty(content[box] === '');
    if (content.agenda.length === 0) return ['agenda'];
    return content.agenda.flatMap((row, index) =>
      agendaFields
        .filter((cell) => row[cell] === '')
        .map((cell) => `agenda.${String(index)}.${cell}`),
    );
  };
  return requiredBoxes.flatMap(emptyIn);
}

export interface PlanToApprove {
  readonly plan: PlanInForce | null;
  readonly chosenCodes: readonly string[];
  readonly completedSteps: number;
}

export type ApprovalRefusal =
  | { ok: false; error: 'plan_approved' | 'plan_changed' | 'regulations_required' }
  | { ok: false; error: 'plan_incomplete'; fields: string[] };

const sameCodes = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((code) => b.includes(code));

/** How many steps are completed once it is approved; read is what the approver had in front. */
export function approvePlan(
  { plan, chosenCodes, completedSteps }: PlanToApprove,
  read: { revision: number; chosenCodes: readonly string[] },
): { ok: true; value: number } | ApprovalRefusal {
  if (isPlanApproved(completedSteps)) return err('plan_approved');
  const { revision, content } = plan ?? { revision: 0, content: emptyAuditPlan };
  if (revision !== read.revision || !sameCodes(chosenCodes, read.chosenCodes)) {
    return err('plan_changed');
  }
  if (chosenCodes.length === 0) return err('regulations_required');
  const fields = missingForApproval(content, chosenCodes);
  if (fields.length > 0) return { ok: false, error: 'plan_incomplete', fields };
  const completed = completeStep(completedSteps, 'plan');
  // The plan is the first step: it is never locked, and above it was not completed.
  return completed.ok ? completed : err('plan_approved');
}

// Nobody can tell whether an uploaded file is signed: who uploads it answers for both signatures.
export const pendingSignatures = (
  drawn: readonly PlanSigner[],
  hasSignedDocument: boolean,
): PlanSigner[] =>
  hasSignedDocument ? [] : planSigners.filter((signer) => !drawn.includes(signer));

export const reasonLimits = { min: 10, max: 500 } as const;

export type NewVersionRefusal = 'reason_required' | 'plan_not_approved';

export function startNewVersion(
  completedSteps: number,
  reason: string,
): Result<{ reason: string; completedSteps: number }, NewVersionRefusal> {
  const trimmed = reason.trim();
  if (trimmed.length < reasonLimits.min || trimmed.length > reasonLimits.max) {
    return err('reason_required');
  }
  const reopened = reopenStep(completedSteps, 'plan');
  return reopened.ok
    ? ok({ reason: trimmed, completedSteps: reopened.value })
    : err('plan_not_approved');
}
