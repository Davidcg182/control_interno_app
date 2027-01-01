import { type AuditPlanContent, emptyAuditPlan, isPlanApproved } from './audit-plan.ts';
import type { PlanSigner } from './drawn-signature.ts';
import { missingForApproval, pendingSignatures } from './plan-approval.ts';

export const planAttentionStatuses = ['pending', 'to_reapprove', 'approved'] as const;
export const startAlerts = ['soon', 'overdue'] as const;

export interface PlanToAttend {
  // The last version; only read while it is not approved. null: nobody wrote it.
  readonly plan: { readonly version: number; readonly content: AuditPlanContent } | null;
  readonly chosenCodes: readonly string[];
  readonly completedSteps: number;
  // Of the approved version.
  readonly drawn: readonly PlanSigner[];
  readonly hasSignedDocument: boolean;
}

export interface PlanAttention {
  readonly status: (typeof planAttentionStatuses)[number];
  readonly regulationsMissing: boolean;
  // Without the norms, and with the agenda as one.
  readonly missingBoxes: number;
  // null: there is no date, it is still far or the plan is approved.
  readonly start: {
    readonly date: string;
    readonly alert: (typeof startAlerts)[number];
  } | null;
  readonly pendingSignatures: readonly PlanSigner[];
}

const daysOfNotice = 5;

// In UTC, where a calendar day always has 24 hours.
const addDays = (day: string, days: number): string =>
  new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);

function startOf(date: string, today: string): PlanAttention['start'] {
  if (date === '' || date > addDays(today, daysOfNotice)) return null;
  return { date, alert: date < today ? 'overdue' : 'soon' };
}

/** What somebody still has to do about the plan of an audit; today is YYYY-MM-DD in Colombia. */
export function planAttentionOf(
  { plan, chosenCodes, completedSteps, drawn, hasSignedDocument }: PlanToAttend,
  today: string,
): PlanAttention {
  if (isPlanApproved(completedSteps)) {
    return {
      status: 'approved',
      regulationsMissing: false,
      missingBoxes: 0,
      start: null,
      pendingSignatures: pendingSignatures(drawn, hasSignedDocument),
    };
  }
  const { version, content } = plan ?? { version: 1, content: emptyAuditPlan };
  const boxes = new Set(missingForApproval(content, chosenCodes).map((path) => path.split('.')[0]));
  const regulationsMissing = boxes.delete('referenceDocuments');
  return {
    status: version > 1 ? 'to_reapprove' : 'pending',
    regulationsMissing,
    missingBoxes: boxes.size,
    start: startOf(content.startDate, today),
    pendingSignatures: [],
  };
}

const urgencyOf = ({ start }: Pick<PlanAttention, 'start'>): number => {
  if (!start) return 2;
  return start.alert === 'overdue' ? 0 : 1;
};

/** Overdue, soon and the rest; within each one, the date closest to today first. */
export function byUrgency(
  a: Pick<PlanAttention, 'start'>,
  b: Pick<PlanAttention, 'start'>,
): number {
  if (urgencyOf(a) !== urgencyOf(b)) return urgencyOf(a) - urgencyOf(b);
  if (!a.start || !b.start || a.start.date === b.start.date) return 0;
  const aIsEarlier = a.start.date < b.start.date;
  return aIsEarlier === (a.start.alert === 'soon') ? -1 : 1;
}
