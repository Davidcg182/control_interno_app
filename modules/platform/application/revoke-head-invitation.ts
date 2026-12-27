import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { type AccountSync, closeAccount } from './account-access.ts';
import type { Actor } from './actor.ts';
import { isOperableEntity, pendingHeadIn, recordOperatorActivity } from './operator-support.ts';
import { catalogedRoles, changeTeam, type TeamDeps } from './team-support.ts';

// A mistyped address could otherwise accept the position for seven days.
export async function revokeHeadInvitation(
  deps: TeamDeps,
  input: { actor: Actor; entityId: string; userId: string; correlationId?: string },
): Promise<Result<{ account: AccountSync }, 'forbidden' | 'unknown_entity' | 'not_found'>> {
  const { actor, entityId, userId, correlationId } = input;
  if (!deps.policy.can(actor, 'operator:head:invite')) return err('forbidden');
  if (!(await isOperableEntity(deps, entityId))) return err('unknown_entity');
  // Read first: revoking deletes the person with their identity.
  const identity = await deps.users.identityOf(entityId, userId, deps.accounts.issuer);
  const roles = await catalogedRoles(deps, entityId);
  const changed = await changeTeam<'not_found'>(deps, entityId, (members) =>
    pendingHeadIn(members, roles, userId)
      ? ok({ kind: 'revoke' as const, userId })
      : err('not_found'),
  );
  if (!changed.ok) return changed;
  await recordOperatorActivity(deps, {
    id: newId(),
    actor,
    action: 'operator:invitation:revoked',
    subject: { type: 'user', id: userId },
    correlationId,
  });
  return ok({ account: await closeAccount(deps, identity, 'revoked') });
}
