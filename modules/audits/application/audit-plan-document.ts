import type { AuditParticipantRole } from '../domain/audit-participant.ts';
import type { AuditPlanContent } from '../domain/audit-plan.ts';
import type { ChosenRegulation } from '../domain/audit-regulations.ts';
import type { AuditFormValues, AuditTeamMember, AvailableRegulation } from './ports.ts';

// The rows of the paper form: the ones without an activity stay blank, to be written by hand.
const agendaRows = 9;

const dayMonthYear = (day: string) => day.split('-').reverse().join('/');

const lines = (...texts: string[]) => texts.filter((text) => text !== '').join('\n');

// What the app knows of an audit plan. The boxes of the approval stay empty without approvedOn, the
// day it is approved. A disabled participant has no name in the team, so they are left out.
export function auditPlanValues(audit: {
  participants: readonly { userId: string; role: AuditParticipantRole }[];
  team: readonly AuditTeamMember[];
  chosen: readonly ChosenRegulation[];
  available: readonly AvailableRegulation[];
  content: AuditPlanContent;
  approvedOn?: string;
}): AuditFormValues {
  const { criteria, agenda, otherReferenceDocuments, ...texts } = audit.content;
  const names = new Map(audit.team.map((m) => [m.userId, m.displayName]));
  const titles = new Map(audit.available.map((r) => [r.code, r.title]));
  // A norm no longer in force has no title here: its code still says which one it is.
  const titleOf = (code: string) => titles.get(code) ?? code;
  const namesOf = (role: AuditParticipantRole) =>
    audit.participants
      .filter((p) => p.role === role)
      .flatMap((p) => names.get(p.userId) ?? [])
      .sort((a, b) => a.localeCompare(b, 'es'))
      .join(', ');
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
    criteria: lines(
      ...criteria.map(({ regulationCode, text }) =>
        [regulationCode === null ? '' : titleOf(regulationCode), text].filter(Boolean).join(': '),
      ),
    ),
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
