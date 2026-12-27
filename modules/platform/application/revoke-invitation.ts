import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { canGrant } from '../domain/team.ts';
import { type AccountSync, closeAccount } from './account-access.ts';
import type { Actor } from './actor.ts';
import { recordActivity } from './record-activity.ts';
import { capabilitiesOfRole, catalogedRoles, changeTeam, type TeamDeps } from './team-support.ts';

export async function revokeInvitation(
  deps: TeamDeps,
  input: { actor: Actor; userId: string; correlationId?: string },
): Promise<Result<{ account: AccountSync }, 'forbidden' | 'not_found' | 'cannot_grant_role'>> {
  const { actor, userId, correlationId } = input;
  const { entityId } = actor;
  if (!deps.policy.can(actor, 'platform:user:invite')) return err('forbidden');
  // Read first: revoking deletes the person with their identity.
  const identity = await deps.users.identityOf(entityId, userId, deps.accounts.issuer);
  const roles = await catalogedRoles(deps, entityId);
  const changed = await changeTeam<'not_found' | 'cannot_grant_role'>(deps, entityId, (members) => {
    const member = members.find((m) => m.userId === userId);
    if (member?.status !== 'invited') return err('not_found');
    if (!canGrant(actor.capabilities, capabilitiesOfRole(roles, member.roleId))) {
      return err('cannot_grant_role');
    }
    return ok({ kind: 'revoke' as const, userId });
  });
  if (!changed.ok) return changed;
  await recordActivity(deps, {
    id: newId(),
    entityId,
    recordedBy: actor.userId,
    origin: 'user',
    action: 'platform:invitation:revoked',
    subject: { type: 'user', id: userId },
    ...(correlationId === undefined ? {} : { correlationId }),
  });
  return ok({ account: await closeAccount(deps, identity, 'revoked') });
}
