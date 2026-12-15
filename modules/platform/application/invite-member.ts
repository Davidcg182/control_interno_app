import { err, ok, type Result } from '@app/kernel/result';
import { EmailAddress } from '../domain/email-address.ts';
import { canGrant } from '../domain/team.ts';
import { User } from '../domain/user.ts';
import type { Actor } from './actor.ts';
import { type EmailTaken, placeInvitation } from './place-invitation.ts';
import type { EmailStatus } from '../domain/email-delivery.ts';
import { deliverInvitation } from './deliver-invitation.ts';
import { recordActivity } from './record-activity.ts';
import { catalogedRoles, type TeamDeps } from './team-support.ts';

export interface InviteMemberInput {
  actor: Actor;
  // Reserved by the idempotency key, so a retry invites nobody twice.
  userId: string;
  name: string;
  email: string;
  roleId: string;
  correlationId?: string;
}

export type InviteMemberResult =
  | Result<
      { userId: string; emailStatus: EmailStatus },
      | 'forbidden'
      | 'empty_display_name'
      | 'invalid_email'
      | 'unknown_role'
      | 'cannot_grant_role'
      | 'admin_limit_reached'
    >
  | EmailTaken;

export async function inviteMember(
  deps: TeamDeps,
  input: InviteMemberInput,
): Promise<InviteMemberResult> {
  const { actor, userId, correlationId } = input;
  const { entityId } = actor;
  if (!deps.policy.can(actor, 'platform:user:invite')) return err('forbidden');
  const email = EmailAddress.parse(input.email);
  if (!email.ok) return email;
  const invitee = User.invite({
    id: userId,
    entityId,
    displayName: input.name,
    email: email.value,
    now: deps.now(),
  });
  if (!invitee.ok) return invitee;
  const roles = await catalogedRoles(deps, entityId);
  const role = roles.find((r) => r.id === input.roleId);
  if (!role) return err('unknown_role');
  if (!canGrant(actor.capabilities, role.capabilities)) return err('cannot_grant_role');
  const placed = await placeInvitation(deps, {
    invitee: invitee.value,
    email: email.value.value,
    role,
    roles,
  });
  if (!placed.ok) return placed;
  // The entry reuses the user id: one invitation per user, so a retry completes it.
  await recordActivity(deps, {
    id: userId,
    entityId,
    recordedBy: actor.userId,
    origin: 'user',
    action: 'platform:user:invited',
    subject: { type: 'user', id: userId },
    ...(correlationId === undefined ? {} : { correlationId }),
  });
  // The invitation is its own first delivery: a retry finds it already claimed.
  const emailStatus = await deliverInvitation(deps, {
    entityId,
    userId,
    deliveryId: userId,
    roleName: role.name,
  });
  return ok({ userId, emailStatus });
}
