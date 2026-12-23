import { type Database, withEntityContext } from '@app/database/client';
import { err, ok } from '@app/kernel/result';
import { eq } from 'drizzle-orm';
import type { EntityRepository } from '../application/index.ts';
import { entities } from './platform.schema.ts';
import { isUniqueViolation } from './postgres-errors.ts';
import { insertRole } from './role-rows.ts';
import { insertUser } from './user-rows.ts';

export function createDrizzleEntityRepository(db: Database): EntityRepository {
  return {
    provision: async (entity, defaultRoles, firstInvitee) => {
      try {
        await withEntityContext(db, entity.id, async (tx) => {
          await tx.insert(entities).values({ entityId: entity.id, name: entity.name });
          for (const role of defaultRoles) await insertRole(tx, role);
          if (firstInvitee) await insertUser(tx, firstInvitee.user, firstInvitee.roleId);
        });
        return ok(undefined);
      } catch (error) {
        if (isUniqueViolation(error, 'entities_pkey')) return err('already_provisioned');
        if (isUniqueViolation(error, 'users_email_unique')) return err('email_already_registered');
        throw error;
      }
    },
    exists: (entityId) =>
      withEntityContext(db, entityId, async (tx) => {
        const rows = await tx
          .select({ entityId: entities.entityId })
          .from(entities)
          .where(eq(entities.entityId, entityId));
        return rows.length > 0;
      }),
    nameOf: (entityId) =>
      withEntityContext(db, entityId, async (tx) => {
        const [row] = await tx
          .select({ name: entities.name })
          .from(entities)
          .where(eq(entities.entityId, entityId));
        return row?.name ?? null;
      }),
  };
}
