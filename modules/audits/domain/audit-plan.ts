import { err, ok, type Result } from '@app/kernel/result';
import { stepsOf } from './audit-steps.ts';

// What people write in the FO-EM-03. The lead, the companions and the norms come from the audit;
// the approval and the signatures, from approving it. A field nobody filled is ''.
export const auditPlanTextFields = [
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
  'otherReferenceDocuments',
  'methodology',
  'observations',
  'openingDate',
  'openingTime',
  'openingPlace',
  'closingDate',
  'closingTime',
  'closingPlace',
] as const;
export type AuditPlanTextField = (typeof auditPlanTextFields)[number];

export const agendaFields = [
  'activity',
  'auditee',
  'auditor',
  'date',
  'startTime',
  'endTime',
  'place',
] as const;
export type AgendaRow = Readonly<Record<(typeof agendaFields)[number], string>>;

export interface PlanCriterion {
  // null: a criterion that is not in any norm, such as an internal manual.
  readonly regulationCode: string | null;
  readonly text: string;
}

export interface AuditPlanContent extends Readonly<Record<AuditPlanTextField, string>> {
  readonly criteria: readonly PlanCriterion[];
  readonly agenda: readonly AgendaRow[];
}

const mapFields = <F extends string>(fields: readonly F[], valueOf: (field: F) => string) =>
  Object.fromEntries(fields.map((field) => [field, valueOf(field)])) as Record<F, string>;

export const emptyAgendaRow: AgendaRow = mapFields(agendaFields, () => '');

export const emptyAuditPlan: AuditPlanContent = {
  ...mapFields(auditPlanTextFields, () => ''),
  criteria: [],
  agenda: [],
};

// A plan kept before a field existed reads it as empty.
export const completeAuditPlan = (stored: Partial<AuditPlanContent>): AuditPlanContent => ({
  ...emptyAuditPlan,
  ...stored,
});

const normalizeAuditPlan = (content: AuditPlanContent): AuditPlanContent => ({
  ...mapFields(auditPlanTextFields, (field) => content[field].trim()),
  criteria: content.criteria
    .map(({ regulationCode, text }) => ({ regulationCode, text: text.trim() }))
    .filter(({ regulationCode, text }) => regulationCode !== null || text !== ''),
  agenda: content.agenda
    .map((row) => mapFields(agendaFields, (field) => row[field].trim()))
    .filter((row) => agendaFields.some((field) => row[field] !== '')),
});

const sameList = <T>(a: readonly T[], b: readonly T[], same: (x: T, y: T) => boolean) =>
  a.length === b.length && a.every((item, i) => same(item, b[i] as T));

// Field by field: jsonb does not keep the order of the keys.
const samePlan = (a: AuditPlanContent, b: AuditPlanContent): boolean =>
  auditPlanTextFields.every((field) => a[field] === b[field]) &&
  sameList(
    a.criteria,
    b.criteria,
    (x, y) => x.regulationCode === y.regulationCode && x.text === y.text,
  ) &&
  sameList(a.agenda, b.agenda, (x, y) => agendaFields.every((field) => x[field] === y[field]));

// Only what is filled is compared. ISO dates and 24-hour times sort as text.
const isBefore = (later: string, earlier: string) =>
  later !== '' && earlier !== '' && later < earlier;

function fieldsOutOfOrder(content: AuditPlanContent): string[] {
  const { startDate, endDate, openingDate, openingTime, closingDate, closingTime } = content;
  const sameDay = openingDate !== '' && openingDate === closingDate;
  return [
    ...(isBefore(endDate, startDate) ? ['endDate'] : []),
    ...(isBefore(closingDate, openingDate) ? ['closingDate'] : []),
    ...(sameDay && isBefore(closingTime, openingTime) ? ['closingTime'] : []),
    ...content.agenda.flatMap(({ startTime, endTime }, index) =>
      startTime !== '' && endTime !== '' && endTime <= startTime
        ? [`agenda.${String(index)}.endTime`]
        : [],
    ),
  ];
}

export interface PlanInForce {
  readonly revision: number;
  readonly content: AuditPlanContent;
}

export interface PlanChange extends PlanInForce {
  readonly changed: boolean;
}

export type PlanRefusal = 'plan_approved' | 'plan_changed' | 'criterion_regulation_not_chosen';

export type PlanChangeResult =
  | Result<PlanChange, PlanRefusal>
  // The paths of the fields, as they were sent.
  | { ok: false; error: 'dates_out_of_order'; fields: string[] };

export const isPlanApproved = (completedSteps: number): boolean =>
  stepsOf(completedSteps).some(({ step, status }) => step === 'plan' && status === 'completed');

// Saying again what is already kept is no change, whatever revision was read: a retry whose first
// answer was lost must not look like somebody else's change.
export function changeAuditPlan(
  current: PlanInForce | null,
  sent: PlanInForce,
  audit: { chosenCodes: readonly string[]; completedSteps: number },
): PlanChangeResult {
  if (isPlanApproved(audit.completedSteps)) return err('plan_approved');
  const { revision, content: keptContent } = current ?? { revision: 0, content: emptyAuditPlan };
  const content = normalizeAuditPlan(sent.content);
  if (samePlan(content, keptContent)) {
    return ok({ changed: false, revision, content: keptContent });
  }
  if (sent.revision !== revision) return err('plan_changed');
  if (!codesInCriteria(content).every((code) => audit.chosenCodes.includes(code))) {
    return err('criterion_regulation_not_chosen');
  }
  const fields = fieldsOutOfOrder(sent.content);
  if (fields.length > 0) return { ok: false, error: 'dates_out_of_order', fields };
  return ok({ changed: true, revision: revision + 1, content });
}

export const codesInCriteria = ({ criteria }: AuditPlanContent): string[] => [
  ...new Set(criteria.flatMap(({ regulationCode }) => regulationCode ?? [])),
];

export const criteriaUsing = ({ criteria }: AuditPlanContent, code: string): number[] =>
  criteria.flatMap(({ regulationCode }, index) => (regulationCode === code ? [index + 1] : []));
