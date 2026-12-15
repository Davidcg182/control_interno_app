import { type Database, type EntityTransaction, withEntityContext } from '@app/database/client';
import { err, ok } from '@app/kernel/result';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import type { TeamChange, TeamMember, TeamRepository } from '../application/index.ts';
import { insertUser } from './user-rows.ts';
import { insertIdentity, unlessAlreadyLinked } from './drizzle-user-repository.ts';
import { userRoles, users } from './platform.schema.ts';
import { isUniqueViolation } from './postgres-errors.ts';

const membersOf = (tx: EntityTransaction, entityId: string): Promise<TeamMember[]> =>
  tx
    .select({
      userId: users.id,
      displayName: users.displayName,
      email: users.email,
      status: users.status,
      invitationExpiresAt: users.invitationExpiresAt,
      roleId: userRoles.roleId,
    })
    .from(users)
    .leftJoin(
      userRoles,
      and(eq(userRoles.entityId, users.entityId), eq(userRoles.userId, users.id)),
    )
    .where(eq(users.entityId, entityId))
    .orderBy(asc(users.createdAt), asc(users.id));

const theUser = (entityId: string, userId: string) =>
  and(eq(users.entityId, entityId), eq(users.id, userId));

async function apply(tx: EntityTransaction, entityId: string, change: TeamChange): Promise<void> {
  if (change.kind === 'invite') {
    await insertUser(tx, change.invitee, change.roleId);
  } else if (change.kind === 'set_role') {
    await tx
      .delete(userRoles)
      .where(and(eq(userRoles.entityId, entityId), eq(userRoles.userId, change.userId)));
    await tx.insert(userRoles).values({ entityId, userId: change.userId, roleId: change.roleId });
  } else if (change.kind === 'set_status') {
    await tx.update(users).set({ status: change.status }).where(theUser(entityId, change.userId));
  } else if (change.kind === 'renew') {
    await tx
      .update(users)
      .set({ invitationExpiresAt: change.expiresAt })
      .where(and(theUser(entityId, change.userId), eq(users.status, 'invited')));
  } else if (change.kind === 'revoke') {
    await tx
      .delete(userRoles)
      .where(and(eq(userRoles.entityId, entityId), eq(userRoles.userId, change.userId)));
    await tx.delete(users).where(theUser(entityId, change.userId));
  }
}

export function createDrizzleTeamRepository(db: Database): TeamRepository {
  return {
    list: (entityId) => withEntityContext(db, entityId, (tx) => membersOf(tx, entityId)),
    change: async (entityId, decide) => {
      try {
        return await withEntityContext(db, entityId, async (tx) => {
          // One team change per entity at a time; released when the transaction ends.
          await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${entityId}, 0))`);
          const decided = decide(await membersOf(tx, entityId));
          if (decided.ok) await apply(tx, entityId, decided.value);
          return decided;
        });
      } catch (error) {
        if (isUniqueViolation(error, 'users_email_unique')) return err('email_already_registered');
        throw error;
      }
    },
    activate: async (entityId, userId, identity) => {
      const activated = await unlessAlreadyLinked(() =>
        withEntityContext(db, entityId, async (tx) => {
          const rows = await tx
            .update(users)
            .set({ status: 'active', invitationExpiresAt: null })
            .where(
              and(
                theUser(entityId, userId),
                eq(users.status, 'invited'),
                gt(users.invitationExpiresAt, sql`now()`),
              ),
            )
            .returning({ id: users.id });
          if (rows.length > 0) await insertIdentity(tx, entityId, userId, identity);
          return rows.length > 0;
        }),
      );
      if (!activated.ok) return activated;
      return activated.value ? ok(undefined) : err('not_pending');
    },
  };
}
