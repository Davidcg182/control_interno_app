import { withEntityContext } from '@app/database/client';
import { ownerPool, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { Reminder } from '../domain/reminder.ts';
import { provisionEntity, registerUser } from '../application/index.ts';
import { createDrizzleEntityRepository } from './drizzle-entity-repository.ts';
import { createDrizzleReminderRepository } from './drizzle-reminder-repository.ts';
import { createDrizzleRoleRepository } from './drizzle-role-repository.ts';
import { createDrizzleUserRepository } from './drizzle-user-repository.ts';
import { reminders } from './platform.schema.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();
const repository = createDrizzleReminderRepository(db);
const users = createDrizzleUserRepository(db);
const roles = createDrizzleRoleRepository(db);

afterAll(async () => {
  await close();
  await owner.end();
});

async function plantEntity() {
  const entity = await provisionEntity(
    { entities: createDrizzleEntityRepository(db), catalogs: [], defaultRoles: [] },
    { name: 'Alcaldía' },
  );
  if (!entity.ok) throw new Error(entity.error);
  return entity.value.entityId;
}

async function plantUser(entityId?: string) {
  const inEntity = entityId ?? (await plantEntity());
  const user = await registerUser(
    { users, roles },
    {
      entityId: inEntity,
      displayName: 'Ana',
      issuer: 'https://idp.test/realms/control-interno',
      subject: newId(),
      roleIds: [],
    },
  );
  if (!user.ok) throw new Error(user.error);
  return { entityId: inEntity, userId: user.value.userId };
}

const reminderOf = (
  user: { entityId: string; userId: string },
  overrides: { subjectId?: string; dueOn?: string; earlyNoticeDays?: number } = {},
) => {
  const reminder = Reminder.schedule({
    id: newId(),
    ...user,
    subject: { type: 'audit', id: overrides.subjectId ?? newId() },
    subjectLabel: 'Auditoría al proceso de contratación',
    dueOn: overrides.dueOn ?? '2026-12-15',
    earlyNoticeDays: overrides.earlyNoticeDays ?? 1,
    today: '2026-12-09',
  });
  if (!reminder.ok) throw new Error(reminder.error);
  return reminder.value;
};

const rowsOf = async (entityId: string, userId: string) => {
  const { rows } = await owner.query<{ id: string; updated_at: Date; created_at: Date }>(
    'select id, created_at, updated_at from reminders where entity_id = $1 and user_id = $2',
    [entityId, userId],
  );
  return rows;
};

describe('DrizzleReminderRepository', () => {
  it('stores the reminder and finds it by user and subject', async () => {
    const ana = await plantUser();
    const reminder = reminderOf(ana, { earlyNoticeDays: 2 });

    await repository.save(reminder);

    expect(await repository.find(ana.entityId, ana.userId, reminder.subject)).toEqual({
      id: reminder.id,
      subjectType: 'audit',
      subjectId: reminder.subject.id,
      subjectLabel: 'Auditoría al proceso de contratación',
      dueOn: '2026-12-15',
      earlyNoticeDays: 2,
    });
  });

  it('reschedules the same subject in place: one row, same id, later updated_at', async () => {
    const ana = await plantUser();
    const first = reminderOf(ana);
    await repository.save(first);

    await repository.save(reminderOf(ana, { subjectId: first.subject.id, dueOn: '2027-01-20' }));

    const rows = await rowsOf(ana.entityId, ana.userId);
    expect(rows.map((r) => r.id)).toEqual([first.id]);
    expect(rows[0]?.updated_at.getTime()).toBeGreaterThan(rows[0]?.created_at.getTime() ?? 0);
    expect(await repository.find(ana.entityId, ana.userId, first.subject)).toMatchObject({
      id: first.id,
      dueOn: '2027-01-20',
    });
  });

  it('lists only the reminders of the user, by due date', async () => {
    const ana = await plantUser();
    const bea = await plantUser(ana.entityId);
    const later = reminderOf(ana, { dueOn: '2027-02-01' });
    const sooner = reminderOf(ana, { dueOn: '2026-12-20' });
    for (const reminder of [later, sooner, reminderOf(bea)]) await repository.save(reminder);

    const listed = await repository.listForUser(ana.entityId, ana.userId, 200);

    expect(listed.map((r) => r.id)).toEqual([sooner.id, later.id]);
  });

  it('removes the reminder and removing it again does nothing', async () => {
    const ana = await plantUser();
    const reminder = reminderOf(ana);
    await repository.save(reminder);

    await repository.remove(ana.entityId, ana.userId, reminder.subject);
    await repository.remove(ana.entityId, ana.userId, reminder.subject);

    expect(await rowsOf(ana.entityId, ana.userId)).toEqual([]);
  });

  it('hides the reminders of A from B even without the entity filter', async () => {
    const ana = await plantUser();
    const bea = await plantUser();
    const ofAna = reminderOf(ana);
    await repository.save(ofAna);
    await repository.save(reminderOf(bea));

    const seenFromB = await withEntityContext(db, bea.entityId, (tx) =>
      tx.select().from(reminders),
    );
    const deletedFromB = await withEntityContext(db, bea.entityId, (tx) =>
      tx.delete(reminders).where(eq(reminders.id, ofAna.id)).returning(),
    );

    expect(seenFromB.map((r) => r.entityId)).toEqual([bea.entityId]);
    expect(deletedFromB).toEqual([]);
    expect(await rowsOf(ana.entityId, ana.userId)).toHaveLength(1);
  });

  it('cannot store a reminder of A for a user of B', async () => {
    const ana = await plantUser();
    const bea = await plantUser();

    await expect(
      repository.save(reminderOf({ entityId: ana.entityId, userId: bea.userId })),
    ).rejects.toMatchObject({ cause: { code: '23503' } });
  });

  it.each([
    ['3 days of early notice', 3, 'Auditoría'],
    ['an empty label', 1, ''],
  ])('rejects %s at the table', async (_case, earlyNoticeDays, label) => {
    const ana = await plantUser();

    await expect(
      owner.query(
        `insert into reminders
           (id, entity_id, user_id, subject_type, subject_id, subject_label, due_on, early_notice_days)
         values ($1, $2, $3, 'audit', $4, $5, '2026-12-15', $6)`,
        [newId(), ana.entityId, ana.userId, newId(), label, earlyNoticeDays],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });
});
