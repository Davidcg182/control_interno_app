import type { AuditParticipantRole } from '../domain/audit-participant.ts';
import type { ChosenRegulation } from '../domain/audit-regulations.ts';
import type { AuditFormValues, AuditTeamMember, AvailableRegulation } from './ports.ts';

// The rows of the paper form: the ones without an activity stay blank, to be written by hand.
const agendaRows = 9;

// What the app knows today of an audit plan; a field that is not here comes out empty. A disabled
// participant has no name in the team, so they are left out.
export function auditPlanValues(audit: {
  participants: readonly { userId: string; role: AuditParticipantRole }[];
  team: readonly AuditTeamMember[];
  chosen: readonly ChosenRegulation[];
  available: readonly AvailableRegulation[];
}): AuditFormValues {
  const names = new Map(audit.team.map((m) => [m.userId, m.displayName]));
  const titles = new Map(audit.available.map((r) => [r.code, r.title]));
  const namesOf = (role: AuditParticipantRole) =>
    audit.participants
      .filter((p) => p.role === role)
      .flatMap((p) => names.get(p.userId) ?? [])
      .sort((a, b) => a.localeCompare(b, 'es'))
      .join(', ');
  return {
    leadAuditor: namesOf('lead_auditor'),
    companionAuditors: namesOf('auditor'),
    // A norm no longer in force has no title here: its code still says which one it is.
    referenceDocuments: audit.chosen.map(({ code }) => titles.get(code) ?? code).join('\n'),
    agenda: Array.from({ length: agendaRows }, () => ({})),
  };
}
