import { err, ok, type Result } from '@app/kernel/result';
import { EmailAddress } from '../domain/email-address.ts';
import type { EmailStatus } from '../domain/email-delivery.ts';
import { adminCapability } from '../domain/team.ts';
import { User } from '../domain/user.ts';
import type { Actor } from './actor.ts';
import { deliverInvitation } from './deliver-invitation.ts';
import { checkOpenEntity, recordOperatorActivity } from './operator-support.ts';
import { type EmailTaken, placeInvitation } from './place-invitation.ts';
import { catalogedRoles, type TeamDeps } from './team-support.ts';

export type InviteHeadResult =
  | Result<
      { entityId: string; userId: string; emailStatus: EmailStatus },
      | 'forbidden'
      | 'unknown_entity'
      | 'entity_deactivated'
      | 'empty_display_name'
      | 'invalid_email'
      | 'admin_limit_reached'
    >
  | EmailTaken;

// Another head of control for an entity that already exists.
export async function inviteHead(
  deps: TeamDeps,
  input: {
    actor: Actor;
    entityId: string;
    // Reserved by the idempotency key, so a retry invites nobody twice.
    userId: string;
    email: string;
    name: string;
    correlationId?: string;
  },
): Promise<InviteHeadResult> {
  const { actor, entityId, userId, correlationId } = input;
  if (!deps.policy.can(actor, 'operator:head:invite')) return err('forbidden');
  const open = await checkOpenEntity(deps, entityId);
  if (!open.ok) return open;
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
  const head = roles.find((role) => role.capabilities.includes(adminCapability));
  if (!head) throw new Error(`Entity ${entityId} has no role that grants ${adminCapability}`);
  const placed = await placeInvitation(deps, {
    invitee: invitee.value,
    email: email.value.value,
    role: head,
    roles,
  });
  if (!placed.ok) return placed;
  await recordOperatorActivity(deps, {
    id: userId,
    actor,
    action: 'operator:head:invited',
    subject: { type: 'user', id: userId },
    correlationId,
  });
  const emailStatus = await deliverInvitation(deps, {
    entityId,
    userId,
    deliveryId: userId,
    roleName: head.name,
  });
  return ok({ entityId, userId, emailStatus });
}
