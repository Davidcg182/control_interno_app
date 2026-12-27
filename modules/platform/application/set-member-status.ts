import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { canGrant, checkAdminLimits } from '../domain/team.ts';
import { type AccountSync, closeAccount, reopenAccount } from './account-access.ts';
import type { Actor } from './actor.ts';
import { recordActivity } from './record-activity.ts';
import {
  candidateOf,
  capabilitiesOfRole,
  catalogedRoles,
  changeTeam,
  type TeamDeps,
} from './team-support.ts';

export type SetMemberStatusError =
  'forbidden' | 'not_found' | 'cannot_grant_role' | 'last_admin_required' | 'admin_limit_reached';

export async function setMemberStatus(
  deps: TeamDeps,
  input: { actor: Actor; userId: string; status: 'active' | 'disabled'; correlationId?: string },
): Promise<Result<{ account: AccountSync }, SetMemberStatusError>> {
  const { actor, userId, status, correlationId } = input;
  const { entityId } = actor;
  if (!deps.policy.can(actor, 'platform:user:disable')) return err('forbidden');
  const roles = await catalogedRoles(deps, entityId);
  const changed = await changeTeam<SetMemberStatusError>(deps, entityId, (members) => {
    const member = members.find((m) => m.userId === userId);
    if (!member || member.status === 'invited') return err('not_found');
    if (!canGrant(actor.capabilities, capabilitiesOfRole(roles, member.roleId))) {
      return err('cannot_grant_role');
    }
    if (member.status === status) return ok({ kind: 'none' as const });
    const limits = checkAdminLimits(
      members.map((m) => candidateOf(m, roles)),
      { ...candidateOf(member, roles), status },
      deps.now(),
    );
    if (!limits.ok) return limits;
    return ok({ kind: 'set_status' as const, userId, status });
  });
  if (!changed.ok) return changed;
  if (changed.value.kind !== 'none') {
    await recordActivity(deps, {
      id: newId(),
      entityId,
      recordedBy: actor.userId,
      origin: 'user',
      action: status === 'active' ? 'platform:user:enabled' : 'platform:user:disabled',
      subject: { type: 'user', id: userId },
      ...(correlationId === undefined ? {} : { correlationId }),
    });
  }
  // Also when nothing changed here: repeating the request completes what the provider missed.
  const identity = await deps.users.identityOf(entityId, userId, deps.accounts.issuer);
  const account =
    status === 'active'
      ? await reopenAccount(deps, identity)
      : await closeAccount(deps, identity, 'disabled');
  return ok({ account });
}
