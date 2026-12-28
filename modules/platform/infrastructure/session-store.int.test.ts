import { createHash } from 'node:crypto';
import { withEntityContext } from '@app/database/client';
import { ownerPool, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { provisionEntity, registerUser } from '../application/index.ts';
import { Session } from '../domain/session.ts';
import { createDrizzleEntityRepository } from './drizzle-entity-repository.ts';
import { createDrizzleRoleRepository } from './drizzle-role-repository.ts';
import { createDrizzleSessionStore } from './drizzle-session-store.ts';
import { createDrizzleUserRepository } from './drizzle-user-repository.ts';
import { sessions } from './platform.schema.ts';

const issuer = 'https://idp.test/realms/control-interno';
const { db, close } = runtimeDatabase();
const owner = ownerPool();
const store = createDrizzleSessionStore(db);
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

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
  const subject = newId();
  const user = await registerUser(
    { users: createDrizzleUserRepository(db), roles: createDrizzleRoleRepository(db) },
    { entityId, displayName: 'Ana', issuer, subject },
  );
  if (!user.ok) throw new Error(user.error);
  return { entityId, userId: user.value.userId, subject };
}

const sessionOf = (
  user: { entityId: string; userId: string; subject: string },
  startedAt = new Date(),
) => Session.start({ id: newId(), issuer, ...user }, startedAt);

async function storedRow(sessionId: string) {
  const { rows } = await owner.query<{ token_hash: string; last_seen_at: Date }>(
    'select token_hash, last_seen_at from sessions where id = $1',
    [sessionId],
  );
  return rows[0];
}

describe('DrizzleSessionStore', () => {
  it('issues a 256-bit token and stores only its SHA-256', async () => {
    const session = sessionOf(await plantUser());

    const token = await store.open(session);

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const row = await storedRow(session.id);
    expect(row?.token_hash).toBe(createHash('sha256').update(token).digest('hex'));
    const { rows } = await owner.query('select * from sessions where id = $1', [session.id]);
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it('finds a session by its exact token as app_runtime without entity context', async () => {
    const session = sessionOf(await plantUser());
    const token = await store.open(session);

    const found = await store.findByToken(token);

    expect(found).toEqual(session);
    expect(
      await store.findByToken(`${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`),
    ).toBeNull();
  });

  it('leaves the table itself unreadable without context', async () => {
    await store.open(sessionOf(await plantUser()));

    const rows = await db.execute(
      sql`select current_user, count(*)::int as n from sessions`,
      'objects',
    );

    expect(rows).toEqual([{ current_user: 'app_runtime', n: 0 }]);
  });

  it('touches and removes a session only from its own entity', async () => {
    const a = await plantUser();
    const b = await plantUser();
    const session = sessionOf(a, minutesAgo(10));
    await store.open(session);
    const before = await storedRow(session.id);

    await store.touch(b.entityId, session.id, new Date());
    await store.remove(b.entityId, session.id);
    const fromB = await withEntityContext(db, b.entityId, (tx) => tx.select().from(sessions));

    expect(await storedRow(session.id)).toEqual(before);
    expect(fromB.filter((row) => row.id === session.id)).toEqual([]);

    const now = new Date();
    await store.touch(a.entityId, session.id, now);
    expect((await storedRow(session.id))?.last_seen_at).toEqual(now);
    await store.remove(a.entityId, session.id);
    expect(await storedRow(session.id)).toBeUndefined();
  });

  it('removes every session of an entity and none of another one (CA1)', async () => {
    const a = await plantUser();
    const b = await plantUser();
    const own = [sessionOf(a), sessionOf(a)];
    const foreign = sessionOf(b);
    for (const session of [...own, foreign]) await store.open(session);

    await store.removeAllOf(a.entityId);

    for (const session of own) expect(await storedRow(session.id)).toBeUndefined();
    expect(await storedRow(foreign.id)).toBeDefined();
  });

  it('cannot point a session of A at a user of B', async () => {
    const a = await plantUser();
    const b = await plantUser();

    await expect(store.open(sessionOf({ ...b, entityId: a.entityId }))).rejects.toMatchObject({
      cause: { code: '23503' },
    });
  });

  it('purges idle and too old sessions of every entity and keeps the live ones', async () => {
    const a = await plantUser();
    const b = await plantUser();
    const idle = sessionOf(a, minutesAgo(31));
    const tooOld = sessionOf(b, minutesAgo(9 * 60));
    const live = [sessionOf(a), sessionOf(b, minutesAgo(29))];
    for (const session of [idle, tooOld, ...live]) await store.open(session);
    // The old one stays active, so only the absolute limit can expire it.
    await owner.query('update sessions set last_seen_at = now() where id = $1', [tooOld.id]);

    // Only this test plants expired sessions in the shared database.
    const purged = await store.purgeExpired(30 * 60_000);

    expect(purged).toBe(2);
    expect(await storedRow(idle.id)).toBeUndefined();
    expect(await storedRow(tooOld.id)).toBeUndefined();
    for (const session of live) expect(await storedRow(session.id)).toBeDefined();
  });
});
