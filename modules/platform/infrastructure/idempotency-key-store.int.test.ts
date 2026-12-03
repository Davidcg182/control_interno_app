import { withEntityContext } from '@app/database/client';
import { ownerPool, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { afterAll, describe, expect, it } from 'vitest';
import { IdempotencyKey, provisionEntity, registerUser } from '../application/index.ts';
import { createDrizzleEntityRepository } from './drizzle-entity-repository.ts';
import { createDrizzleIdempotencyKeyStore } from './drizzle-idempotency-key-store.ts';
import { createDrizzleRoleRepository } from './drizzle-role-repository.ts';
import { createDrizzleUserRepository } from './drizzle-user-repository.ts';
import { idempotencyKeys } from './platform.schema.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();
const store = createDrizzleIdempotencyKeyStore(db);
const dayMs = 24 * 60 * 60_000;

afterAll(async () => {
  await close();
  await owner.end();
});

async function plantUser() {
  const entity = await provisionEntity(
    { entities: createDrizzleEntityRepository(db), catalogs: [], defaultRoles: [] },
    { name: 'Alcaldía' },
  );
  if (!entity.ok) throw new Error(entity.error);
  const { entityId } = entity.value;
  const user = await registerUser(
    { users: createDrizzleUserRepository(db), roles: createDrizzleRoleRepository(db) },
    {
      entityId,
      displayName: 'Ana',
      issuer: 'https://idp.test/realms/control-interno',
      subject: newId(),
      roleIds: [],
    },
  );
  if (!user.ok) throw new Error(user.error);
  return { entityId, userId: user.value.userId };
}

const keyOf = (user: { entityId: string; userId: string }, key = newId(), hash = 'a') =>
  IdempotencyKey.claim({
    ...user,
    key,
    operation: 'audits:audit:create',
    requestHash: hash.repeat(64),
    resourceId: newId(),
  });

const ageKey = (key: string, hours: number) =>
  owner.query(
    `update idempotency_keys set created_at = now() - make_interval(hours => $2) where key = $1`,
    [key, hours],
  );

const storedKeys = async (keys: string[]) => {
  const { rows } = await owner.query<{ key: string }>(
    'select key from idempotency_keys where key = any($1::uuid[]) order by key',
    [keys],
  );
  return rows.map((row) => row.key);
};

describe('DrizzleIdempotencyKeyStore', () => {
  it('stores a new key and returns the stored one on the next claim', async () => {
    const ana = await plantUser();
    const first = keyOf(ana);

    const stored = await store.claim(first);
    const again = await store.claim(keyOf(ana, first.key, 'b'));

    expect(stored).toEqual(first);
    expect(again).toEqual(first);
    expect(await storedKeys([first.key])).toEqual([first.key]);
  });

  it('keeps the same key of another entity apart and hides it from that entity', async () => {
    const ana = await plantUser();
    const bea = await plantUser();
    const ofAna = keyOf(ana);

    await store.claim(ofAna);
    const ofBea = await store.claim(keyOf(bea, ofAna.key));
    const seenFromBea = await withEntityContext(db, bea.entityId, (tx) =>
      tx.select().from(idempotencyKeys),
    );

    expect(ofBea.resourceId).not.toBe(ofAna.resourceId);
    expect(seenFromBea.map((row) => row.entityId)).toEqual([bea.entityId]);
  });

  it('cannot store a key of A for a user of B', async () => {
    const ana = await plantUser();
    const bea = await plantUser();

    await expect(store.claim(keyOf({ ...bea, entityId: ana.entityId }))).rejects.toMatchObject({
      cause: { code: '23503' },
    });
  });

  it('purges the keys older than the max age of every entity and keeps the recent ones', async () => {
    const ana = await plantUser();
    const bea = await plantUser();
    const old = [keyOf(ana), keyOf(bea)];
    const recent = [keyOf(ana), keyOf(bea)];
    for (const key of [...old, ...recent]) await store.claim(key);
    for (const key of old) await ageKey(key.key, 25);
    await ageKey(recent[0]?.key ?? '', 23);

    // Only this test ages keys in the shared database.
    const purged = await store.purgeOlderThan(dayMs);

    expect(purged).toBe(2);
    expect(await storedKeys([...old, ...recent].map((k) => k.key))).toEqual(
      recent.map((k) => k.key).sort(),
    );
  });
});
