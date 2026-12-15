import { newId } from '@app/kernel/id';
import { ok, type Result } from '@app/kernel/result';
import { EmailAddress } from '../domain/email-address.ts';
import { Entity } from '../domain/entity.ts';
import type { ModuleCatalog } from '../domain/module-catalog.ts';
import { adminCapability } from '../domain/team.ts';
import { User } from '../domain/user.ts';
import type { EmailStatus } from '../domain/email-delivery.ts';
import { deliverInvitation, type InvitationMailDeps } from './deliver-invitation.ts';
import { emailTaken, type EmailTaken } from './place-invitation.ts';
import type { InvitationDirectory } from './ports.ts';
import { defaultRolesOf, type RoleTemplate } from './provision-entity.ts';

export type InviteTenantResult =
  | Result<
      { entityId: string; userId: string; emailStatus: EmailStatus },
      'empty_name' | 'empty_display_name' | 'invalid_email'
    >
  | EmailTaken;

// Operator only: how an entity enters the platform, with the invitation of its first head.
export async function inviteTenant(
  deps: InvitationMailDeps & {
    invitations: InvitationDirectory;
    catalogs: readonly ModuleCatalog[];
    defaultRoles: readonly RoleTemplate[];
    now: () => Date;
  },
  input: { entityName: string; email: string; name: string },
): Promise<InviteTenantResult> {
  const entity = Entity.create({ id: newId(), name: input.entityName });
  if (!entity.ok) return entity;
  const email = EmailAddress.parse(input.email);
  if (!email.ok) return email;
  const invitee = User.invite({
    id: newId(),
    entityId: entity.value.id,
    displayName: input.name,
    email: email.value,
    now: deps.now(),
  });
  if (!invitee.ok) return invitee;
  const roles = defaultRolesOf(deps, entity.value.id);
  const head = roles.find((role) => role.capabilities.map(String).includes(adminCapability));
  if (!head) throw new Error(`No default role grants ${adminCapability}`);

  const address = email.value.value;
  await deps.invitations.releaseExpired(address);
  if (await deps.invitations.registeredSince(address)) return emailTaken(deps, address);
  const provisioned = await deps.entities.provision(entity.value, roles, {
    user: invitee.value,
    roleId: head.id,
  });
  if (!provisioned.ok) return emailTaken(deps, address);
  const ids = { entityId: entity.value.id, userId: invitee.value.id };
  const emailStatus = await deliverInvitation(deps, {
    ...ids,
    deliveryId: ids.userId,
    roleName: head.name,
  });
  return ok({ ...ids, emailStatus });
}
