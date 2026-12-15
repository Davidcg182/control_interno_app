import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { canResend, type EmailStatus } from '../domain/email-delivery.ts';
import { EmailAddress } from '../domain/email-address.ts';
import { invitationExpiry } from '../domain/invitation.ts';
import { adminCapability, canGrant, checkAdminLimits } from '../domain/team.ts';
import type { Actor } from './actor.ts';
import { deliverInvitation } from './deliver-invitation.ts';
import type { TeamMember, TeamRole } from './ports.ts';
import { recordActivity } from './record-activity.ts';
import {
  capabilitiesOfRole,
  candidateOf,
  catalogedRoles,
  changeTeam,
  type TeamDeps,
} from './team-support.ts';

type ResendDeps = Omit<TeamDeps, 'policy' | 'activityLog' | 'invitations'>;

export type ResendResult = Result<
  { userId: string; emailStatus: EmailStatus },
  'not_found' | 'admin_limit_reached' | 'resend_too_soon'
>;

const invitedIn = (members: readonly TeamMember[], userId: string) =>
  members.find((m) => m.userId === userId && m.status === 'invited');

// A renewed head invitation takes a seat again, so it goes through the limits under the team lock.
async function renew(deps: ResendDeps, entityId: string, userId: string, roles: TeamRole[]) {
  const expiresAt = invitationExpiry(deps.now());
  return changeTeam(deps, entityId, (members) => {
    const member = invitedIn(members, userId);
    if (!member) return err('not_found');
    const limits = checkAdminLimits(
      members.map((m) => candidateOf(m, roles)),
      { ...candidateOf(member, roles), invitationExpiresAt: expiresAt },
      deps.now(),
    );
    if (!limits.ok) return err('admin_limit_reached');
    return ok({ kind: 'renew' as const, userId, expiresAt });
  });
}

// There is one live invitation per person: resending renews it and replaces its earlier emails.
// A retried request (same delivery id) only reports what its first attempt left.
async function resend(
  deps: ResendDeps,
  input: { entityId: string; member: TeamMember; roles: TeamRole[]; deliveryId: string },
  record: () => Promise<void>,
): Promise<ResendResult> {
  const { entityId, member, roles, deliveryId } = input;
  const { userId } = member;
  const latest = (await deps.emailDeliveries.latestInvitations(entityId)).find(
    (d) => d.userId === userId,
  );
  if (latest?.deliveryId === deliveryId) return ok({ userId, emailStatus: latest.status });
  if (!canResend(latest ?? null, deps.now())) return err('resend_too_soon');
  const renewed = await renew(deps, entityId, userId, roles);
  if (!renewed.ok) return renewed;
  await record();
  await deps.emailDeliveries.expireInvitations(entityId, userId, deliveryId);
  const roleName = roles.find((role) => role.id === member.roleId)?.name ?? '';
  const emailStatus = await deliverInvitation(deps, { entityId, userId, deliveryId, roleName });
  return ok({ userId, emailStatus });
}

export async function resendInvitation(
  deps: TeamDeps,
  input: { actor: Actor; userId: string; deliveryId: string; correlationId?: string },
): Promise<ResendResult | Result<never, 'forbidden' | 'cannot_grant_role'>> {
  const { actor, userId, deliveryId, correlationId } = input;
  const { entityId } = actor;
  if (!deps.policy.can(actor, 'platform:user:invite')) return err('forbidden');
  const roles = await catalogedRoles(deps, entityId);
  const member = invitedIn(await deps.team.list(entityId), userId);
  if (!member) return err('not_found');
  if (!canGrant(actor.capabilities, capabilitiesOfRole(roles, member.roleId))) {
    return err('cannot_grant_role');
  }
  return resend(deps, { entityId, member, roles, deliveryId }, () =>
    recordActivity(deps, {
      id: deliveryId,
      entityId,
      recordedBy: actor.userId,
      origin: 'user',
      action: 'platform:invitation:resent',
      subject: { type: 'user', id: userId },
      ...(correlationId === undefined ? {} : { correlationId }),
    }),
  );
}

// Operator only (pnpm tenant:invite --resend): the pending head of control with that email.
export async function resendHeadInvitation(
  deps: ResendDeps,
  input: { entityId: string; email: string },
): Promise<ResendResult | Result<never, 'invalid_email'>> {
  const { entityId } = input;
  const email = EmailAddress.parse(input.email);
  if (!email.ok) return email;
  const roles = await catalogedRoles(deps, entityId);
  const member = (await deps.team.list(entityId)).find(
    (m) =>
      m.email === email.value.value &&
      m.status === 'invited' &&
      capabilitiesOfRole(roles, m.roleId).includes(adminCapability),
  );
  if (!member) return err('not_found');
  return resend(deps, { entityId, member, roles, deliveryId: newId() }, () => Promise.resolve());
}
