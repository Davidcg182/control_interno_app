import { err, ok, type Result } from '@app/kernel/result';
import type { EmailStatus } from '../domain/email-delivery.ts';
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
    // Of the latest invitation email; null for members and for invitations never emailed.
    emailStatus: EmailStatus | null;
  })[];
  roles: (Pick<TeamRole, 'id' | 'name'> & { assignable: boolean })[];
}

export async function listTeam(
  deps: Pick<TeamDeps, 'team' | 'roles' | 'catalogs' | 'policy' | 'now' | 'emailDeliveries'>,
  input: { actor: Actor },
): Promise<Result<TeamView, 'forbidden'>> {
  const { actor } = input;
  if (!deps.policy.can(actor, 'platform:user:read')) return err('forbidden');
  const roles = await catalogedRoles(deps, actor.entityId);
  const members = await deps.team.list(actor.entityId);
  const deliveries = await deps.emailDeliveries.latestInvitations(actor.entityId);
  const emailStatusOf = (member: TeamMember) =>
    member.status === 'invited'
      ? (deliveries.find((d) => d.userId === member.userId)?.status ?? null)
      : null;
  return ok({
    members: members.map((member) => ({
      ...member,
      expired:
        member.status === 'invited' &&
        member.invitationExpiresAt !== null &&
        !isInvitationLive(member.invitationExpiresAt, deps.now()),
      manageable: canGrant(actor.capabilities, capabilitiesOfRole(roles, member.roleId)),
      emailStatus: emailStatusOf(member),
    })),
    roles: roles.map(({ id, name, capabilities }) => ({
      id,
      name,
      assignable: canGrant(actor.capabilities, capabilities),
    })),
  });
}
