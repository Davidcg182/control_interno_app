import type { Result } from '@app/kernel/result';
import { catalogedCapabilities, type ModuleCatalog } from '../domain/module-catalog.ts';
import type { AdminCandidate } from '../domain/team.ts';
import type { AccessPolicy } from './access-policy.ts';
import type { InvitationMailDeps } from './deliver-invitation.ts';
import type {
  ActivityLog,
  InvitationDirectory,
  RoleRepository,
  TeamChange,
  TeamMember,
  TeamRepository,
  TeamRole,
} from './ports.ts';

export interface TeamDeps extends InvitationMailDeps {
  team: TeamRepository;
  roles: RoleRepository;
  catalogs: readonly ModuleCatalog[];
  invitations: InvitationDirectory;
  policy: AccessPolicy;
  activityLog: ActivityLog;
  now: () => Date;
}

// A capability dropped from the catalog may linger in stored roles: it counts for nothing.
export async function catalogedRoles(
  deps: { roles: RoleRepository; catalogs: readonly ModuleCatalog[] },
  entityId: string,
): Promise<TeamRole[]> {
  const known = catalogedCapabilities(deps.catalogs);
  const roles = await deps.roles.list(entityId);
  // Seeded roles are hierarchical: the one that grants the most comes first.
  return roles
    .map((role) => ({ ...role, capabilities: role.capabilities.filter((c) => known.has(c)) }))
    .sort((a, b) => b.capabilities.length - a.capabilities.length || a.name.localeCompare(b.name));
}

export const capabilitiesOfRole = (
  roles: readonly TeamRole[],
  roleId: string | null,
): readonly string[] => roles.find((role) => role.id === roleId)?.capabilities ?? [];

export const candidateOf = (member: TeamMember, roles: readonly TeamRole[]): AdminCandidate => ({
  userId: member.userId,
  status: member.status,
  invitationExpiresAt: member.invitationExpiresAt,
  capabilities: capabilitiesOfRole(roles, member.roleId),
});

// For changes that are not invitations: those cannot collide on an email.
export async function changeTeam<E extends string>(
  deps: { team: TeamRepository },
  entityId: string,
  decide: (members: readonly TeamMember[]) => Result<TeamChange, E>,
): Promise<Result<TeamChange, E>> {
  const changed = await deps.team.change(entityId, decide);
  if (!changed.ok && changed.error === 'email_already_registered') {
    throw new Error('Only an invitation can collide on an email');
  }
  return changed as Result<TeamChange, E>;
}
