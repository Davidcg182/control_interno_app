import { ownerPool, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { disableUser, provisionEntity, registerUser } from '../application/index.ts';
import { createDrizzleEntityRepository } from './drizzle-entity-repository.ts';
import { createDrizzleRoleRepository } from './drizzle-role-repository.ts';
import { createDrizzleUserRepository } from './drizzle-user-repository.ts';
import { createPostgresIdentityDirectory } from './postgres-identity-directory.ts';

const issuer = 'https://idp.test/realms/control-interno';
const { db, close } = runtimeDatabase();
const owner = ownerPool();
const users = createDrizzleUserRepository(db);
const directory = createPostgresIdentityDirectory(db);
const entities = createDrizzleEntityRepository(db);

afterAll(async () => {
  await close();
  await owner.end();
});

async function plantUser(subject: string) {
  const entity = await provisionEntity(
    { entities, catalogs: [], defaultRoles: [] },
    { name: 'Alcaldía' },
  );
  if (!entity.ok) throw new Error(entity.error);
  const { entityId } = entity.value;
  const user = await registerUser(
    { users, roles: createDrizzleRoleRepository(db) },
    { entityId, displayName: 'Ana', issuer, subject },
  );
  if (!user.ok) throw new Error(user.error);
  return { entityId, userId: user.value.userId };
}

describe('resolve_external_identity, called by app_runtime without entity context', () => {
  it('returns the exact user and entity of the pair', async () => {
    const subject = newId();
    const planted = await plantUser(subject);

    expect(await directory.resolve(issuer, subject)).toEqual(planted);
  });

  it('returns nothing for an unknown pair or another issuer', async () => {
    const subject = newId();
    await plantUser(subject);

    expect(await directory.resolve(issuer, newId())).toBeNull();
    expect(await directory.resolve('https://other-idp.test', subject)).toBeNull();
  });

  it('returns nothing for a disabled user', async () => {
    const subject = newId();
    const planted = await plantUser(subject);

    await disableUser({ users }, planted);

    expect(await directory.resolve(issuer, subject)).toBeNull();
  });

  it('returns nothing while the entity is deactivated, and the user again once it is back (CA2, CA6)', async () => {
    const subject = newId();
    const planted = await plantUser(subject);
    const other = newId();
    const untouched = await plantUser(other);
    const { entityId } = planted;
    const change = { entityId, note: null, changedByUserId: newId() };

    await entities.setStatus({ ...change, id: newId(), status: 'deactivated' });
    expect(await directory.resolve(issuer, subject)).toBeNull();
    expect(await directory.resolve(issuer, other)).toEqual(untouched);

    await entities.setStatus({ ...change, id: newId(), status: 'active' });
    expect(await directory.resolve(issuer, subject)).toEqual(planted);
  });

  it('leaves the table itself unreadable without context', async () => {
    await plantUser(newId());
    const rows = await db.execute(
      sql`select current_user, count(*)::int as n from external_identities`,
      'objects',
    );

    expect(rows).toEqual([{ current_user: 'app_runtime', n: 0 }]);
  });

  it('is a safe SECURITY DEFINER function: fixed search_path, no EXECUTE for PUBLIC', async () => {
    const { rows } = await owner.query<{
      prosecdef: boolean;
      proconfig: string[];
      public_execute: boolean;
    }>(
      `select prosecdef, proconfig,
              has_function_privilege('public', p.oid, 'execute') as public_execute
         from pg_proc p where proname = 'resolve_external_identity'`,
    );

    expect(rows).toEqual([
      { prosecdef: true, proconfig: ['search_path=public, pg_temp'], public_execute: false },
    ]);
  });
});
