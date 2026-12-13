import { err, ok, type Result } from '@app/kernel/result';
import { isInvitationLive } from './invitation.ts';
import type { UserStatus } from './user.ts';

// Who holds this capability counts as a head of control: role names are never compared.
export const adminCapability = 'platform:role:assign';
export const adminLimits = { minActive: 1, max: 2 } as const;

export interface AdminCandidate {
  readonly userId: string;
  readonly status: UserStatus;
  readonly invitationExpiresAt: Date | null;
  readonly capabilities: readonly string[];
}

export const canGrant = (
  actorCapabilities: readonly string[],
  targetCapabilities: readonly string[],
): boolean => targetCapabilities.every((capability) => actorCapabilities.includes(capability));

const isAdmin = (member: AdminCandidate) => member.capabilities.includes(adminCapability);

const activeAdmins = (members: readonly AdminCandidate[]) =>
  members.filter((m) => isAdmin(m) && m.status === 'active').length;

// Active admins plus invitations that can still be accepted: both hold a seat.
const seatedAdmins = (members: readonly AdminCandidate[], now: Date) =>
  activeAdmins(members) +
  members.filter(
    (m) =>
      isAdmin(m) &&
      m.status === 'invited' &&
      m.invitationExpiresAt !== null &&
      isInvitationLive(m.invitationExpiresAt, now),
  ).length;

// `next` is how one member would look after the change. Only a change that makes things worse is
// rejected, so an entity already outside the limits can still be repaired.
export function checkAdminLimits(
  members: readonly AdminCandidate[],
  next: AdminCandidate,
  now: Date,
): Result<void, 'last_admin_required' | 'admin_limit_reached'> {
  const after = [...members.filter((m) => m.userId !== next.userId), next];
  if (
    activeAdmins(members) >= adminLimits.minActive &&
    activeAdmins(after) < adminLimits.minActive
  ) {
    return err('last_admin_required');
  }
  const seated = seatedAdmins(after, now);
  if (seated > adminLimits.max && seated > seatedAdmins(members, now)) {
    return err('admin_limit_reached');
  }
  return ok(undefined);
}
