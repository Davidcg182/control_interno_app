import { type Database, type EntityTransaction, withEntityContext } from '@app/database/client';
import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { and, eq } from 'drizzle-orm';
import type { UserRepository } from '../application/index.ts';
import type { ExternalIdentity } from '../domain/external-identity.ts';
import { User } from '../domain/user.ts';
import { externalIdentities, userRoles, users } from './platform.schema.ts';
import { isUniqueViolation } from './postgres-errors.ts';

async function insertIdentity(
  tx: EntityTransaction,
  entityId: string,
  userId: string,
  identity: ExternalIdentity,
): Promise<void> {
  const { issuer, subject } = identity;
  await tx.insert(externalIdentities).values({ id: newId(), entityId, userId, issuer, subject });
}

// The (issuer, subject) constraint is global; the whole transaction rolls back when it fires.
async function unlessAlreadyLinked(
  write: () => Promise<void>,
): Promise<Result<void, 'identity_already_linked'>> {
  try {
    await write();
    return ok(undefined);
  } catch (error) {
    if (isUniqueViolation(error, 'external_identities_issuer_subject_unique')) {
      return err('identity_already_linked');
    }
    throw error;
  }
}

export function createDrizzleUserRepository(db: Database): UserRepository {
  return {
    register: (user, identity, roleIds) =>
      unlessAlreadyLinked(() =>
        withEntityContext(db, user.entityId, async (tx) => {
          const { id, entityId, displayName, email, status } = user;
          await tx.insert(users).values({ id, entityId, displayName, email, status });
          await insertIdentity(tx, entityId, id, identity);
          if (roleIds.length > 0) {
            await tx
              .insert(userRoles)
              .values(roleIds.map((roleId) => ({ entityId, userId: id, roleId })));
          }
        }),
      ),
    linkIdentity: (entityId, userId, identity) =>
      unlessAlreadyLinked(() =>
        withEntityContext(db, entityId, (tx) => insertIdentity(tx, entityId, userId, identity)),
      ),
    findById: async (entityId, userId) => {
      const [row] = await withEntityContext(db, entityId, (tx) =>
        tx
          .select()
          .from(users)
          .where(and(eq(users.entityId, entityId), eq(users.id, userId))),
      );
      return row ? User.restore(row) : null;
    },
    updateStatus: async (user) => {
      await withEntityContext(db, user.entityId, (tx) =>
        tx
          .update(users)
          .set({ status: user.status })
          .where(and(eq(users.entityId, user.entityId), eq(users.id, user.id))),
      );
    },
  };
}
