import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import type { EntityStatus } from '../domain/entity-status.ts';
import type { AccessPolicy } from './access-policy.ts';
import type { AccountSync } from './account-access.ts';
import type { Actor } from './actor.ts';
import { isOperableEntity, recordOperatorActivity } from './operator-support.ts';
import type {
  ActivityLog,
  EntityRepository,
  IdentityAccounts,
  PendingEntityRequests,
  SessionStore,
  TeamRepository,
  UserRepository,
} from './ports.ts';
import { syncAccounts } from './sync-accounts.ts';

export interface EntityStatusDeps {
  entities: EntityRepository;
  sessions: SessionStore;
  requests: PendingEntityRequests;
  team: TeamRepository;
  users: UserRepository;
  accounts: IdentityAccounts;
  activityLog: ActivityLog;
  policy: AccessPolicy;
}

// The access ends with the status, before anything that may fail. Every later step can be repeated
// and hangs from the stored change, so a retry completes what is missing and duplicates nothing.
export async function setEntityStatus(
  deps: EntityStatusDeps,
  input: {
    actor: Actor;
    entityId: string;
    status: EntityStatus;
    note?: string | undefined;
    correlationId?: string;
  },
): Promise<Result<{ accounts: AccountSync }, 'forbidden' | 'unknown_entity'>> {
  const { actor, entityId, status, correlationId } = input;
  if (!deps.policy.can(actor, 'operator:entity:deactivate')) return err('forbidden');
  if (!(await isOperableEntity(deps, entityId))) return err('unknown_entity');
  const change = await deps.entities.setStatus({
    id: newId(),
    entityId,
    status,
    note: input.note?.trim() || null,
    changedByUserId: actor.userId,
  });
  if (!change) return ok({ accounts: 'synced' });
  await recordOperatorActivity(deps, {
    id: change.id,
    actor,
    recordedBy: change.changedByUserId,
    action: status === 'active' ? 'operator:entity:reactivated' : 'operator:entity:deactivated',
    subject: { type: 'entity', id: entityId },
    correlationId,
  });
  if (status === 'deactivated') {
    // Already useless, but a quick reactivation would bring them back.
    await deps.sessions.removeAllOf(entityId);
    await deps.requests.cancelAll({ actor, entityId, closureId: change.id });
  }
  return ok({ accounts: await syncAccounts(deps, entityId, status) });
}
