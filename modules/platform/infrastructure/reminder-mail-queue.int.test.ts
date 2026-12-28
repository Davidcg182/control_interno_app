import { runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { afterAll, describe, expect, it } from 'vitest';
import { Reminder } from '../domain/reminder.ts';
import { provisionEntity, registerUser } from '../application/index.ts';
import { createDrizzleEntityRepository } from './drizzle-entity-repository.ts';
import { createDrizzleReminderRepository } from './drizzle-reminder-repository.ts';
import { createDrizzleRoleRepository } from './drizzle-role-repository.ts';
import { createDrizzleUserRepository } from './drizzle-user-repository.ts';
import { createPostgresReminderMailQueue } from './postgres-reminder-mail-queue.ts';

const { db, close } = runtimeDatabase();
const users = createDrizzleUserRepository(db);
const reminders = createDrizzleReminderRepository(db);
const queue = createPostgresReminderMailQueue(db);
const entities = createDrizzleEntityRepository(db);

afterAll(close);

async function plantUser() {
  const entity = await provisionEntity(
    { entities, catalogs: [], defaultRoles: [] },
    { name: 'Alcaldía' },
  );
  if (!entity.ok) throw new Error(entity.error);
  const user = await registerUser(
    { users, roles: createDrizzleRoleRepository(db) },
    {
      entityId: entity.value.entityId,
      displayName: 'Ana',
      issuer: 'https://idp.test',
      subject: newId(),
    },
  );
  if (!user.ok) throw new Error(user.error);
  return { entityId: entity.value.entityId, userId: user.value.userId };
}

async function plantReminder(
  user: { entityId: string; userId: string },
  dueOn: string,
  earlyNoticeDays = 1,
) {
  const reminder = Reminder.schedule({
    id: newId(),
    ...user,
    subject: { type: 'audit', id: newId() },
    subjectLabel: 'Auditoría al proceso de contratación',
    dueOn,
    earlyNoticeDays,
    today: '2026-12-01',
  });
  if (!reminder.ok) throw new Error(reminder.error);
  await reminders.save(reminder.value);
  return reminder.value.id;
}

describe('PostgresReminderMailQueue', () => {
  it('lists the reminders of active users that are due or within their early notice', async () => {
    const ana = await plantUser();
    const bea = await plantUser();
    const overdue = await plantReminder(ana, '2026-12-10');
    const dueToday = await plantReminder(bea, '2026-12-14');
    const upcomingTwoDays = await plantReminder(ana, '2026-12-16', 2);
    const tooEarly = await plantReminder(ana, '2026-12-16', 1);
    const disabled = await plantUser();
    const ofDisabled = await plantReminder(disabled, '2026-12-14');
    const user = await users.findById(disabled.entityId, disabled.userId);
    if (!user) throw new Error('missing user');
    await users.updateStatus(user.disable());

    const due = await queue.listDue('2026-12-14');
    const ours = [overdue, dueToday, upcomingTwoDays, tooEarly, ofDisabled];

    expect(due.filter((item) => ours.includes(item.reminderId))).toEqual(
      expect.arrayContaining([
        { entityId: ana.entityId, reminderId: overdue },
        { entityId: bea.entityId, reminderId: dueToday },
        { entityId: ana.entityId, reminderId: upcomingTwoDays },
      ]),
    );
    expect(due.map((item) => item.reminderId)).not.toContain(tooEarly);
    expect(due.map((item) => item.reminderId)).not.toContain(ofDisabled);
  });

  it('lists none of a deactivated entity until it is back (CA4, CA6)', async () => {
    const ana = await plantUser();
    const bea = await plantUser();
    const ofAna = await plantReminder(ana, '2026-12-14');
    const ofBea = await plantReminder(bea, '2026-12-14');
    const change = { entityId: ana.entityId, note: null, changedByUserId: newId() };
    const listed = async () =>
      (await queue.listDue('2026-12-14'))
        .map((item) => item.reminderId)
        .filter((id) => [ofAna, ofBea].includes(id));

    await entities.setStatus({ ...change, id: newId(), status: 'deactivated' });
    expect(await listed()).toEqual([ofBea]);

    await entities.setStatus({ ...change, id: newId(), status: 'active' });
    expect((await listed()).sort()).toEqual([ofAna, ofBea].sort());
  });
});
