import { type Database, type EntityTransaction, withEntityContext } from '@app/database/client';
import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { and, eq } from 'drizzle-orm';
import type { UserRepository } from '../application/index.ts';
import { ExternalIdentity } from '../domain/external-identity.ts';
import { User } from '../domain/user.ts';
import { externalIdentities, users } from './platform.schema.ts';
import { isUniqueViolation } from './postgres-errors.ts';
import { insertUser } from './user-rows.ts';

async function insertIdentity(
  tx: EntityTransaction,
  entityId: string,
  userId: string,
  identity: ExternalIdentity,
): Promise<void> {
  const { issuer, subject } = identity;
  await tx.insert(externalIdentities).values({ id: newId(), entityId, userId, issuer, subject });
}

const identityOfUser = (entityId: string, userId: string, issuer: string) =>
  and(
    eq(externalIdentities.entityId, entityId),
    eq(externalIdentities.userId, userId),
    eq(externalIdentities.issuer, issuer),
  );

// The (issuer, subject) constraint is global; the whole transaction rolls back when it fires.
async function unlessAlreadyLinked<T>(
  write: () => Promise<T>,
): Promise<Result<T, 'identity_already_linked'>> {
  try {
    return ok(await write());
  } catch (error) {
    if (isUniqueViolation(error, 'external_identities_issuer_subject_unique')) {
      return err('identity_already_linked');
    }
    throw error;
  }
}

export function createDrizzleUserRepository(db: Database): UserRepository {
  return {
    register: async (user, identity, roleId) => {
      try {
        return await unlessAlreadyLinked(() =>
          withEntityContext(db, user.entityId, async (tx) => {
            await insertUser(tx, user, roleId);
            await insertIdentity(tx, user.entityId, user.id, identity);
          }),
        );
      } catch (error) {
        if (isUniqueViolation(error, 'users_email_unique')) return err('email_already_registered');
        throw error;
      }
    },
    linkIdentity: (entityId, userId, identity) =>
      unlessAlreadyLinked(() =>
        withEntityContext(db, entityId, (tx) => insertIdentity(tx, entityId, userId, identity)),
      ),
    identityOf: async (entityId, userId, issuer) => {
      const [row] = await withEntityContext(db, entityId, (tx) =>
        tx
          .select()
          .from(externalIdentities)
          .where(identityOfUser(entityId, userId, issuer)),
      );
      const identity = row ? ExternalIdentity.create(row) : null;
      return identity?.ok ? identity.value : null;
    },
    replaceIdentity: (entityId, userId, identity) =>
      unlessAlreadyLinked(() =>
        withEntityContext(db, entityId, async (tx) => {
          await tx
            .delete(externalIdentities)
            .where(identityOfUser(entityId, userId, identity.issuer));
          await insertIdentity(tx, entityId, userId, identity);
        }),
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
