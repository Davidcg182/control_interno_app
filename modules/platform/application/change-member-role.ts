import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { canGrant, checkAdminLimits } from '../domain/team.ts';
import type { Actor } from './actor.ts';
import { recordActivity } from './record-activity.ts';
import {
  candidateOf,
  capabilitiesOfRole,
  catalogedRoles,
  changeTeam,
  type TeamDeps,
} from './team-support.ts';

export type ChangeMemberRoleError =
  | 'forbidden'
  | 'not_found'
  | 'unknown_role'
  | 'cannot_grant_role'
  | 'last_admin_required'
  | 'admin_limit_reached';

export async function changeMemberRole(
  deps: TeamDeps,
  input: { actor: Actor; userId: string; roleId: string; correlationId?: string },
): Promise<Result<void, ChangeMemberRoleError>> {
  const { actor, userId, correlationId } = input;
  const { entityId } = actor;
  if (!deps.policy.can(actor, 'platform:role:assign')) return err('forbidden');
  const roles = await catalogedRoles(deps, entityId);
  const role = roles.find((r) => r.id === input.roleId);
  if (!role) return err('unknown_role');
  const changed = await changeTeam<ChangeMemberRoleError>(deps, entityId, (members) => {
    const member = members.find((m) => m.userId === userId);
    // An invitation is not a member yet: it is revoked and sent again.
    if (!member || member.status === 'invited') return err('not_found');
    const current = capabilitiesOfRole(roles, member.roleId);
    if (!canGrant(actor.capabilities, current)) return err('cannot_grant_role');
    if (!canGrant(actor.capabilities, role.capabilities)) return err('cannot_grant_role');
    if (member.roleId === role.id) return ok({ kind: 'none' as const });
    const limits = checkAdminLimits(
      members.map((m) => candidateOf(m, roles)),
      { ...candidateOf(member, roles), capabilities: role.capabilities },
      deps.now(),
    );
    if (!limits.ok) return limits;
    return ok({ kind: 'set_role' as const, userId, roleId: role.id });
  });
  if (!changed.ok) return changed;
  if (changed.value.kind === 'none') return ok(undefined);
  await recordActivity(deps, {
    id: newId(),
    entityId,
    recordedBy: actor.userId,
    origin: 'user',
    action: 'platform:user:role_changed',
    subject: { type: 'user', id: userId },
    ...(correlationId === undefined ? {} : { correlationId }),
  });
  return ok(undefined);
}
