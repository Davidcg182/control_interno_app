import { err, ok, type Result } from '@app/kernel/result';
import { isInvitationLive } from '../domain/invitation.ts';
import { operatorEntityId } from '../domain/operator.ts';
import { adminCapability } from '../domain/team.ts';
import type { AccessPolicy } from './access-policy.ts';
import type { Actor } from './actor.ts';
import type { EntityDirectory, EntityHead, EntityOverview } from './ports.ts';

export interface EntityView extends Omit<EntityOverview, 'heads'> {
  heads: (EntityHead & { expired: boolean })[];
}

// What managing the arrival of an entity needs and nothing else of it.
export async function listEntities(
  deps: { entityDirectory: EntityDirectory; policy: AccessPolicy; now: () => Date },
  input: { actor: Actor },
): Promise<Result<EntityView[], 'forbidden'>> {
  if (!deps.policy.can(input.actor, 'operator:entity:read')) return err('forbidden');
  const entities = await deps.entityDirectory.list(adminCapability);
  const view = (head: EntityHead) => {
    const { status, invitationExpiresAt: expiresAt } = head;
    const invited = status === 'invited';
    return {
      ...head,
      expired: invited && expiresAt !== null && !isInvitationLive(expiresAt, deps.now()),
      emailStatus: invited ? head.emailStatus : null,
    };
  };
  return ok(
    entities
      .filter((entity) => entity.entityId !== operatorEntityId)
      .map((entity) => ({ ...entity, heads: entity.heads.map(view) })),
  );
}
