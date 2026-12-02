import { type Database, withEntityContext } from '@app/database/client';
import { eq } from 'drizzle-orm';
import type { EntityRepository } from '../application/index.ts';
import { entities } from './platform.schema.ts';
import { insertRole } from './role-rows.ts';

export function createDrizzleEntityRepository(db: Database): EntityRepository {
  return {
    provision: (entity, defaultRoles) =>
      withEntityContext(db, entity.id, async (tx) => {
        await tx.insert(entities).values({ entityId: entity.id, name: entity.name });
        for (const role of defaultRoles) await insertRole(tx, role);
      }),
    exists: (entityId) =>
      withEntityContext(db, entityId, async (tx) => {
        const rows = await tx
          .select({ entityId: entities.entityId })
          .from(entities)
          .where(eq(entities.entityId, entityId));
        return rows.length > 0;
      }),
  };
}
