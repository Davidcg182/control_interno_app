import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { EmailAddress } from '../domain/email-address.ts';
import type { ModuleCatalog } from '../domain/module-catalog.ts';
import { adminCapability } from '../domain/team.ts';
import { User } from '../domain/user.ts';
import { type EmailTaken, placeInvitation } from './place-invitation.ts';
import type {
  EntityRepository,
  InvitationDirectory,
  RoleRepository,
  TeamRepository,
} from './ports.ts';
import { catalogedRoles } from './team-support.ts';

export type InviteHeadResult =
  | Result<
      { entityId: string; userId: string },
      'unknown_entity' | 'empty_display_name' | 'invalid_email' | 'admin_limit_reached'
    >
  | EmailTaken;

// Operator only: another head of control for an entity that already exists (the only one left).
export async function inviteHead(
  deps: {
    entities: EntityRepository;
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
  return ok({ entityId, userId: invitee.value.id });
}
