import { err, ok, type Result } from '@app/kernel/result';
import { EmailAddress } from '../domain/email-address.ts';
import type { EmailStatus } from '../domain/email-delivery.ts';
import { Entity } from '../domain/entity.ts';
import { adminCapability } from '../domain/team.ts';
import { User } from '../domain/user.ts';
import type { Actor } from './actor.ts';
import { deliverInvitation } from './deliver-invitation.ts';
import { type OperatorDeps, recordOperatorActivity } from './operator-support.ts';
import { emailTaken, type EmailTaken } from './place-invitation.ts';
import { defaultRolesOf } from './provision-entity.ts';

export type InviteTenantResult =
  | Result<
      { entityId: string; userId: string; emailStatus: EmailStatus },
      'forbidden' | 'empty_name' | 'empty_display_name' | 'invalid_email'
    >
  | EmailTaken;

// How an entity enters the platform: with its roles and the invitation of its first head.
export async function inviteTenant(
  deps: OperatorDeps,
  input: {
    actor: Actor;
    // Reserved by the idempotency key. The first head shares it, so a retry finds both.
    entityId: string;
    entityName: string;
    email: string;
    name: string;
    correlationId?: string;
  },
): Promise<InviteTenantResult> {
  const { actor, entityId, correlationId } = input;
  if (!deps.policy.can(actor, 'operator:entity:invite')) return err('forbidden');
  const entity = Entity.create({ id: entityId, name: input.entityName });
  if (!entity.ok) return entity;
  const email = EmailAddress.parse(input.email);
  if (!email.ok) return email;
  const userId = entityId;
  const invitee = User.invite({
    id: userId,
    entityId,
    displayName: input.name,
    email: email.value,
    now: deps.now(),
  });
  if (!invitee.ok) return invitee;
  const roles = defaultRolesOf(deps, entityId);
  const head = roles.find((role) => role.capabilities.map(String).includes(adminCapability));
  if (!head) throw new Error(`No default role grants ${adminCapability}`);

  if (!(await deps.entities.exists(entityId))) {
    const address = email.value.value;
    await deps.invitations.releaseExpired(address);
    if (await deps.invitations.registeredSince(address)) return emailTaken(deps, address);
    const provisioned = await deps.entities.provision(entity.value, roles, {
      user: invitee.value,
      roleId: head.id,
    });
    if (!provisioned.ok && provisioned.error === 'email_already_registered') {
      return emailTaken(deps, address);
    }
  }
  await recordOperatorActivity(deps, {
    id: entityId,
    actor,
    action: 'operator:entity:invited',
    subject: { type: 'entity', id: entityId },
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
