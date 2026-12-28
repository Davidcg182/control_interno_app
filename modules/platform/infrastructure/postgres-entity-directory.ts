import { type Database, withEntityContext } from '@app/database/client';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { EntityDirectory, EntityHead, EntityOverview } from '../application/index.ts';
import {
  emailDeliveries,
  entities,
  entityStatusChanges,
  roleCapabilities,
  userRoles,
  users,
} from './platform.schema.ts';

// list_entity_ids is the only step across entities and answers ids; each entity is then read under
// its own RLS, one at a time so a long list never takes every connection of the pool.
export function createPostgresEntityDirectory(db: Database): EntityDirectory {
  return {
    list: async (headCapability) => {
      const ids = await db.execute<{ entity_id: string }>(
        sql`select entity_id from list_entity_ids()`,
        'objects',
      );
      const overviews: EntityOverview[] = [];
      for (const { entity_id: entityId } of ids) {
        const overview = await overviewOf(db, entityId, headCapability);
        if (overview) overviews.push(overview);
      }
      return overviews;
    },
  };
}

async function overviewOf(
  db: Database,
  entityId: string,
  headCapability: string,
): Promise<EntityOverview | null> {
  const rows = await withEntityContext(db, entityId, (tx) => {
    const heads = tx
      .select({
        userId: users.id,
        displayName: users.displayName,
        email: users.email,
        status: users.status,
        invitationExpiresAt: users.invitationExpiresAt,
        invitedAt: users.createdAt,
      })
      .from(users)
      .innerJoin(
        userRoles,
        and(eq(userRoles.entityId, users.entityId), eq(userRoles.userId, users.id)),
      )
      .innerJoin(
        roleCapabilities,
        and(
          eq(roleCapabilities.entityId, userRoles.entityId),
          eq(roleCapabilities.roleId, userRoles.roleId),
          eq(roleCapabilities.capability, headCapability),
        ),
      )
      .where(eq(users.entityId, entityId))
      .as('heads');
    const latestEmail = tx
      .selectDistinctOn([emailDeliveries.userId], {
        userId: emailDeliveries.userId,
        emailStatus: emailDeliveries.status,
      })
      .from(emailDeliveries)
      .where(and(eq(emailDeliveries.entityId, entityId), eq(emailDeliveries.kind, 'invitation')))
      .orderBy(emailDeliveries.userId, desc(emailDeliveries.createdAt), desc(emailDeliveries.id))
      .as('latest_email');
    const lastChange = tx
      .select({ at: entityStatusChanges.createdAt, note: entityStatusChanges.note })
      .from(entityStatusChanges)
      .where(eq(entityStatusChanges.entityId, entityId))
      .orderBy(desc(entityStatusChanges.createdAt))
      .limit(1)
      .as('last_change');
    return tx
      .select({
        name: entities.name,
        createdAt: entities.createdAt,
        entityStatus: entities.status,
        changedAt: lastChange.at,
        note: lastChange.note,
        userId: heads.userId,
        displayName: heads.displayName,
        email: heads.email,
        status: heads.status,
        invitationExpiresAt: heads.invitationExpiresAt,
        emailStatus: latestEmail.emailStatus,
      })
      .from(entities)
      .leftJoin(lastChange, sql`true`)
      .leftJoin(heads, sql`true`)
      .leftJoin(latestEmail, eq(latestEmail.userId, heads.userId))
      .where(eq(entities.entityId, entityId))
      .orderBy(asc(heads.invitedAt), asc(heads.userId));
  });
  const [entity] = rows;
  if (!entity) return null;
  const heads = rows.flatMap((row): EntityHead[] => {
    const { userId, displayName, status, email, invitationExpiresAt, emailStatus } = row;
    if (userId === null || displayName === null || status === null) return [];
    return [{ userId, displayName, email, status, invitationExpiresAt, emailStatus }];
  });
  const { name, createdAt, entityStatus: status, changedAt, note } = entity;
  const deactivation = status === 'deactivated' && changedAt ? { at: changedAt, note } : null;
  return { entityId, name, createdAt, status, deactivation, heads };
}
