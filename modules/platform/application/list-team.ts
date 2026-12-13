import { err, ok, type Result } from '@app/kernel/result';
import { isInvitationLive } from '../domain/invitation.ts';
import { canGrant } from '../domain/team.ts';
import type { Actor } from './actor.ts';
import type { TeamMember, TeamRole } from './ports.ts';
import { capabilitiesOfRole, catalogedRoles, type TeamDeps } from './team-support.ts';

export interface TeamView {
  members: (Omit<TeamMember, 'invitationExpiresAt'> & {
    invitationExpiresAt: Date | null;
    expired: boolean;
    manageable: boolean;
  })[];
  roles: (Pick<TeamRole, 'id' | 'name'> & { assignable: boolean })[];
}

export async function listTeam(
  deps: Pick<TeamDeps, 'team' | 'roles' | 'catalogs' | 'policy' | 'now'>,
  input: { actor: Actor },
): Promise<Result<TeamView, 'forbidden'>> {
  const { actor } = input;
  if (!deps.policy.can(actor, 'platform:user:read')) return err('forbidden');
  const roles = await catalogedRoles(deps, actor.entityId);
  const members = await deps.team.list(actor.entityId);
  return ok({
    members: members.map((member) => ({
      ...member,
      expired:
        member.status === 'invited' &&
        member.invitationExpiresAt !== null &&
        !isInvitationLive(member.invitationExpiresAt, deps.now()),
      manageable: canGrant(actor.capabilities, capabilitiesOfRole(roles, member.roleId)),
    })),
    roles: roles.map(({ id, name, capabilities }) => ({
      id,
      name,
      assignable: canGrant(actor.capabilities, capabilities),
    })),
  });
}
