import type { AuditParticipantRole } from '../domain/audit-participant.ts';
import type { AuditPlanContent } from '../domain/audit-plan.ts';
import type { ChosenRegulation } from '../domain/audit-regulations.ts';
import { dayMonthYear, lines, namesByRole, regulationTitles } from './audit-document-parts.ts';
import type { AuditFormValues, AuditTeamMember, AvailableRegulation } from './ports.ts';

// The rows of the paper form: the ones without an activity stay blank, to be written by hand.
const agendaRows = 9;

// What the app knows of an audit plan. The boxes of the approval stay empty without approvedOn, the
// day it is approved.
export function auditPlanValues(audit: {
  participants: readonly { userId: string; role: AuditParticipantRole }[];
  team: readonly AuditTeamMember[];
  chosen: readonly ChosenRegulation[];
  available: readonly AvailableRegulation[];
  content: AuditPlanContent;
  approvedOn?: string;
}): AuditFormValues {
  const { criteria, agenda, otherReferenceDocuments, ...texts } = audit.content;
  const namesOf = namesByRole(audit);
  const { titleOf, linesOf } = regulationTitles(audit.available);
  const [deliveryYear = '', deliveryMonth = '', deliveryDay = ''] =
    audit.approvedOn?.split('-') ?? [];
  return {
    ...texts,
    startDate: dayMonthYear(texts.startDate),
    endDate: dayMonthYear(texts.endDate),
    openingDate: dayMonthYear(texts.openingDate),
    closingDate: dayMonthYear(texts.closingDate),
    leadAuditor: namesOf('lead_auditor'),
    companionAuditors: namesOf('auditor'),
    criteria: linesOf(criteria),
    referenceDocuments: lines(
      ...audit.chosen.map(({ code }) => titleOf(code)),
      otherReferenceDocuments,
    ),
    ...(audit.approvedOn === undefined
      ? {}
      : { approvedMark: 'X', deliveryDay, deliveryMonth, deliveryYear }),
    agenda: [
      ...agenda.map((row) => ({ ...row, date: dayMonthYear(row.date) })),
      ...Array.from({ length: Math.max(0, agendaRows - agenda.length) }, () => ({})),
    ],
  };
}
