import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { EmailAddress } from '../domain/email-address.ts';
import type { ModuleCatalog } from '../domain/module-catalog.ts';
import { adminCapability } from '../domain/team.ts';
import { User } from '../domain/user.ts';
import type { EmailStatus } from '../domain/email-delivery.ts';
import { deliverInvitation, type InvitationMailDeps } from './deliver-invitation.ts';
import { type EmailTaken, placeInvitation } from './place-invitation.ts';
import type { InvitationDirectory, RoleRepository, TeamRepository } from './ports.ts';
import { catalogedRoles } from './team-support.ts';

export type InviteHeadResult =
  | Result<
      { entityId: string; userId: string; emailStatus: EmailStatus },
      'unknown_entity' | 'empty_display_name' | 'invalid_email' | 'admin_limit_reached'
    >
  | EmailTaken;

// Operator only: another head of control for an entity that already exists (the only one left).
export async function inviteHead(
  deps: InvitationMailDeps & {
    roles: RoleRepository;
    team: TeamRepository;
    invitations: InvitationDirectory;
    catalogs: readonly ModuleCatalog[];
    now: () => Date;
  },
  input: { entityId: string; email: string; name: string },
): Promise<InviteHeadResult> {
  const { entityId } = input;
  if (!(await deps.entities.exists(entityId))) return err('unknown_entity');
  const email = EmailAddress.parse(input.email);
  if (!email.ok) return email;
  const invitee = User.invite({
    id: newId(),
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
  const userId = invitee.value.id;
  const emailStatus = await deliverInvitation(deps, {
    entityId,
    userId,
    deliveryId: userId,
    roleName: head.name,
  });
  return ok({ entityId, userId, emailStatus });
}
