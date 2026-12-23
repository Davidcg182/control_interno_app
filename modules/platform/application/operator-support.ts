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
    action: `operator:${string}`;
    subject: { type: 'entity' | 'user'; id: string };
    correlationId?: string | undefined;
  },
): Promise<void> => {
  const { id, actor, action, subject, correlationId } = input;
  return recordActivity(deps, {
    id,
    entityId: actor.entityId,
    recordedBy: actor.userId,
    origin: 'user',
    action,
    subject,
    ...(correlationId === undefined ? {} : { correlationId }),
  });
};
