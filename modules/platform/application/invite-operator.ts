import { newId } from '@app/kernel/id';
import { ok, type Result } from '@app/kernel/result';
import { EmailAddress } from '../domain/email-address.ts';
import type { EmailStatus } from '../domain/email-delivery.ts';
import { operatorAccess, operatorEntityId } from '../domain/operator.ts';
import { User } from '../domain/user.ts';
import { deliverInvitation } from './deliver-invitation.ts';
import { ensureOperatorEntity } from './ensure-operator-entity.ts';
import { type EmailTaken, placeInvitation } from './place-invitation.ts';
import type { InvitationDirectory } from './ports.ts';
import type { RoleTemplate } from './provision-entity.ts';
import { resend, type ResendDeps } from './resend-invitation.ts';
import { catalogedRoles } from './team-support.ts';

export type InviteOperatorResult =
  | Result<
      { userId: string; emailStatus: EmailStatus },
      | 'empty_display_name'
      | 'invalid_email'
      | 'admin_limit_reached'
      | 'not_found'
      | 'resend_too_soon'
    >
  | EmailTaken;

// Command only: somebody has to bring in the first operator. No actor signs it, so it leaves no
// activity entry; the operator's own arrival does (platform:user:joined).
export async function inviteOperator(
  deps: ResendDeps & { invitations: InvitationDirectory; operatorRole: RoleTemplate },
  input: { email: string; name: string },
): Promise<InviteOperatorResult> {
  const entityId = operatorEntityId;
  const email = EmailAddress.parse(input.email);
  if (!email.ok) return email;
  const userId = newId();
  const invitee = User.invite({
    id: userId,
    entityId,
    displayName: input.name,
    email: email.value,
    now: deps.now(),
  });
  if (!invitee.ok) return invitee;
  await ensureOperatorEntity(deps);
  const roles = await catalogedRoles(deps, entityId);
  const address = email.value.value;
  const pending = (await deps.team.list(entityId)).find(
    (member) => member.email === address && member.status === 'invited',
  );
  if (pending) {
    const renewal = { entityId, member: pending, roles, deliveryId: newId() };
    return resend(deps, renewal, () => Promise.resolve());
  }
  const role = roles.find((r) => r.capabilities.includes(operatorAccess));
  if (!role) throw new Error(`The operators' entity has no role that grants ${operatorAccess}`);
  const placed = await placeInvitation(deps, {
    invitee: invitee.value,
    email: address,
    role,
    roles,
  });
  if (!placed.ok) return placed;
  const emailStatus = await deliverInvitation(deps, {
    entityId,
    userId,
    deliveryId: userId,
    roleName: role.name,
  });
  return ok({ userId, emailStatus });
}
