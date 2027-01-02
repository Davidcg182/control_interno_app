import type { AuditParticipantRole } from '../domain/audit-participant.ts';
import type { PlanCriterion } from '../domain/audit-plan.ts';
import type { AuditTeamMember, AvailableRegulation } from './ports.ts';

// What the documents of an audit write the same way.

export const dayMonthYear = (day: string) => day.split('-').reverse().join('/');

export const lines = (...texts: string[]) => texts.filter((text) => text !== '').join('\n');

// A disabled participant has no name in the team, so they are left out.
export function namesByRole(audit: {
  participants: readonly { userId: string; role: AuditParticipantRole }[];
  team: readonly AuditTeamMember[];
}) {
  const names = new Map(audit.team.map((m) => [m.userId, m.displayName]));
  return (role: AuditParticipantRole) =>
    audit.participants
      .filter((p) => p.role === role)
      .flatMap((p) => names.get(p.userId) ?? [])
      .sort((a, b) => a.localeCompare(b, 'es'))
      .join(', ');
}

export function regulationTitles(available: readonly AvailableRegulation[]) {
  const titles = new Map(available.map((r) => [r.code, r.title]));
  // A norm no longer in force has no title here: its code still says which one it is.
  const titleOf = (code: string) => titles.get(code) ?? code;
  return {
    titleOf,
    linesOf: (criteria: readonly PlanCriterion[]) =>
      lines(
        ...criteria.map(({ regulationCode, text }) =>
          [regulationCode === null ? '' : titleOf(regulationCode), text].filter(Boolean).join(': '),
        ),
      ),
  };
}
