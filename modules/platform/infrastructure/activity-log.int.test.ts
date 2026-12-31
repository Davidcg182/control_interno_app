import { withEntityContext } from '@app/database/client';
import { ownerPool, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { provisionEntity, recordActivity, registerUser } from '../application/index.ts';
import { createDrizzleActivityLog } from './drizzle-activity-log.ts';
import { createDrizzleEntityRepository } from './drizzle-entity-repository.ts';
import { createDrizzleRoleRepository } from './drizzle-role-repository.ts';
import { createDrizzleUserRepository } from './drizzle-user-repository.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();
const activityLog = createDrizzleActivityLog(db);

afterAll(async () => {
  await close();
  await owner.end();
});

async function plantEntry() {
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
    },
  );
  if (!user.ok) throw new Error(user.error);
  const id = newId();
  await recordActivity(
    { activityLog },
    {
      id,
      entityId,
      recordedBy: user.value.userId,
      origin: 'user',
      action: 'platform:session:started',
    },
  );
  return { id, entityId, userId: user.value.userId };
}

const rowOf = async (id: string) => {
  const { rows } = await owner.query('select * from activity_log_entries where id = $1', [id]);
  return rows[0] as Record<string, unknown> | undefined;
};

const entriesOf = async (entityId: string) => {
  const { rows } = await owner.query<{ n: number }>(
    'select count(*)::int as n from activity_log_entries where entity_id = $1',
    [entityId],
  );
  return rows[0]?.n;
};

describe('activity_log_entries is append-only', () => {
  it.each([
    [
      'UPDATE',
      (id: string) =>
        sql`update activity_log_entries set action = 'platform:session:ended' where id = ${id}`,
    ],
    ['DELETE', (id: string) => sql`delete from activity_log_entries where id = ${id}`],
    ['TRUNCATE', () => sql`truncate activity_log_entries`],
  ])('rejects %s from app_runtime for lack of privilege (42501)', async (_case, statement) => {
    const entry = await plantEntry();
    const before = await rowOf(entry.id);

    await expect(
      withEntityContext(db, entry.entityId, (tx) => tx.execute(statement(entry.id))),
    ).rejects.toMatchObject({ cause: { code: '42501' } });

    expect(await rowOf(entry.id)).toEqual(before);
  });

  it.each([
    ['UPDATE', `update activity_log_entries set action = 'platform:session:ended' where id = $1`],
    ['DELETE', 'delete from activity_log_entries where id = $1'],
    ['TRUNCATE', 'truncate activity_log_entries'],
  ])('rejects %s from the owner through the trigger (2F003)', async (_case, statement) => {
    const entry = await plantEntry();
    const before = await rowOf(entry.id);

    await expect(
      owner.query(statement, statement.includes('$1') ? [entry.id] : []),
    ).rejects.toMatchObject({ code: '2F003', message: 'activity_log_entries is append-only' });

    expect(await rowOf(entry.id)).toEqual(before);
    expect(await entriesOf(entry.entityId)).toBe(1);
  });

  it('stamps occurred_at with the transaction time even if the insert brings another', async () => {
    const entry = await plantEntry();
    const backdated = new Date(Date.now() - 365 * 24 * 60 * 60_000);

    const { rows } = await owner.query<{ occurred_at: Date; tx_now: Date }>(
      `insert into activity_log_entries (id, entity_id, recorded_by, origin, action, occurred_at)
       values ($1, $2, $3, 'user', 'platform:session:started', $4)
       returning occurred_at, now() as tx_now`,
      [newId(), entry.entityId, entry.userId, backdated],
    );

    expect(rows[0]?.occurred_at).toEqual(rows[0]?.tx_now);
    expect(rows[0]?.occurred_at).not.toEqual(backdated);
  });

  it('leaves details null on an entry recorded without them', async () => {
    const entry = await plantEntry();

    expect(await rowOf(entry.id)).toMatchObject({ details: null });
  });

  it('shows no entry to app_runtime without entity context (fails closed)', async () => {
    await plantEntry();

    const rows = await db.execute(
      sql`select current_user, count(*)::int as n from activity_log_entries`,
      'objects',
    );

    expect(rows).toEqual([{ current_user: 'app_runtime', n: 0 }]);
  });
});
