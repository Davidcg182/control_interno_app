import { type Database, withEntityContext } from '@app/database/client';
import { err, ok } from '@app/kernel/result';
import { desc, eq } from 'drizzle-orm';
import type { EntityRepository, EntityStatusChange } from '../application/index.ts';
import { entities, entityStatusChanges } from './platform.schema.ts';
import { isUniqueViolation } from './postgres-errors.ts';
import { insertRole } from './role-rows.ts';
import { insertUser } from './user-rows.ts';

type ChangeRow = typeof entityStatusChanges.$inferSelect;

const toChange = ({ createdAt, ...change }: ChangeRow): EntityStatusChange => ({
  ...change,
  changedAt: createdAt,
});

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
    statusOf: (entityId) =>
      withEntityContext(db, entityId, async (tx) => {
        const [row] = await tx
          .select({ status: entities.status })
          .from(entities)
          .where(eq(entities.entityId, entityId));
        return row?.status ?? null;
      }),
    setStatus: ({ entityId, ...change }) =>
      withEntityContext(db, entityId, async (tx) => {
        // Locks the row, so two changes at once are decided and stored one after the other.
        const [current] = await tx
          .select({ status: entities.status })
          .from(entities)
          .where(eq(entities.entityId, entityId))
          .for('update');
        if (current && current.status !== change.status) {
          await tx
            .update(entities)
            .set({ status: change.status })
            .where(eq(entities.entityId, entityId));
          await tx.insert(entityStatusChanges).values({ ...change, entityId });
        }
        const [last] = await tx
          .select()
          .from(entityStatusChanges)
          .where(eq(entityStatusChanges.entityId, entityId))
          .orderBy(desc(entityStatusChanges.createdAt))
          .limit(1);
        return last ? toChange(last) : null;
      }),
  };
}
