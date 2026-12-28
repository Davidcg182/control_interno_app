import { err, ok, type Result } from '@app/kernel/result';
import { operatorEntityId } from '../domain/operator.ts';
import { adminCapability } from '../domain/team.ts';
import type { Actor } from './actor.ts';
import type { ActivityLog, EntityRepository, TeamMember, TeamRole } from './ports.ts';
import type { RoleTemplate } from './provision-entity.ts';
import { recordActivity } from './record-activity.ts';
import { capabilitiesOfRole, type TeamDeps } from './team-support.ts';

export interface OperatorDeps extends TeamDeps {
  defaultRoles: readonly RoleTemplate[];
}

// The operators' own entity has no heads of control: to these use cases it does not exist.
export const isOperableEntity = async (
  deps: { entities: EntityRepository },
  entityId: string,
): Promise<boolean> => entityId !== operatorEntityId && (await deps.entities.exists(entityId));

// Where the operator may still send invitations.
export const checkOpenEntity = async (
  deps: { entities: EntityRepository },
  entityId: string,
): Promise<Result<void, 'unknown_entity' | 'entity_deactivated'>> => {
  const status = entityId === operatorEntityId ? null : await deps.entities.statusOf(entityId);
  if (!status) return err('unknown_entity');
  return status === 'active' ? ok(undefined) : err('entity_deactivated');
};

// All the operator may touch of an entity's people.
export const pendingHeadIn = (
  members: readonly TeamMember[],
  roles: readonly TeamRole[],
  userId: string,
): TeamMember | undefined =>
  members.find(
    (m) =>
      m.userId === userId &&
      m.status === 'invited' &&
      capabilitiesOfRole(roles, m.roleId).includes(adminCapability),
  );

// Written in the operator's own entity: an entry must be signed by a user of its entity.
export const recordOperatorActivity = (
  deps: { activityLog: ActivityLog },
  input: {
    id: string;
    actor: Actor;
    // Another operator may complete the entry of who made the change.
    recordedBy?: string;
    action: `operator:${string}`;
    subject: { type: 'entity' | 'user'; id: string };
    correlationId?: string | undefined;
  },
): Promise<void> => {
  const { id, actor, action, subject, correlationId } = input;
  return recordActivity(deps, {
    id,
    entityId: actor.entityId,
    recordedBy: input.recordedBy ?? actor.userId,
    origin: 'user',
    action,
    subject,
    ...(correlationId === undefined ? {} : { correlationId }),
  });
};
