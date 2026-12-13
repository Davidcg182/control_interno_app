import { err, ok, type Result } from '@app/kernel/result';
import { checkAdminLimits } from '../domain/team.ts';
import type { User } from '../domain/user.ts';
import type { InvitationDirectory, TeamRepository, TeamRole } from './ports.ts';
import { candidateOf } from './team-support.ts';

export interface EmailTaken {
  ok: false;
  error: 'email_already_registered';
  registeredSince: Date;
}

export async function emailTaken(
  deps: { invitations: InvitationDirectory; now: () => Date },
  email: string,
): Promise<EmailTaken> {
  // The holder may have been released between the collision and this read.
  const registeredSince = (await deps.invitations.registeredSince(email)) ?? deps.now();
  return { ok: false, error: 'email_already_registered', registeredSince };
}

// Shared by every way of inviting into an existing entity. An invitee id already in the team is a
// retry of the same request: nothing changes and it succeeds.
export async function placeInvitation(
  deps: { team: TeamRepository; invitations: InvitationDirectory; now: () => Date },
  input: { invitee: User; email: string; role: TeamRole; roles: readonly TeamRole[] },
): Promise<Result<void, 'admin_limit_reached'> | EmailTaken> {
  const { invitee, email, role, roles } = input;
  await deps.invitations.releaseExpired(email);
  const registeredSince = await deps.invitations.registeredSince(email);
  const placed = await deps.team.change(invitee.entityId, (members) => {
    if (members.some((m) => m.userId === invitee.id)) return ok({ kind: 'none' as const });
    if (registeredSince) return err('email_already_registered');
    const next = {
      userId: invitee.id,
      status: invitee.status,
      invitationExpiresAt: invitee.invitationExpiresAt,
      capabilities: role.capabilities,
    };
    const limits = checkAdminLimits(
      members.map((m) => candidateOf(m, roles)),
      next,
      deps.now(),
    );
    // An invitation takes no active seat away: the only limit it can break is the maximum.
    if (!limits.ok) return err('admin_limit_reached');
    return ok({ kind: 'invite' as const, invitee, roleId: role.id });
  });
  if (placed.ok) return ok(undefined);
  if (placed.error === 'email_already_registered') return emailTaken(deps, email);
  return err(placed.error);
}
