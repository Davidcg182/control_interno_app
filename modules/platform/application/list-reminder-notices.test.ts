import { describe, expect, it } from 'vitest';
import type { Actor } from './actor.ts';
import { listReminderNotices } from './list-reminder-notices.ts';
import { registerUser } from './register-user.ts';
import { scheduleReminder } from './schedule-reminder.ts';
import { auditorActor, createFakeReminderSubjects } from './testing/fake-reminder-subjects.ts';
import { auditorRoleOf, createInMemoryPlatform } from './testing/in-memory-platform.ts';
import { plantActiveUser, testIssuer } from './testing/sessions.ts';

async function setup() {
  const platform = createInMemoryPlatform();
  const fake = createFakeReminderSubjects();
  let today = '2026-01-01';
  const deps = { reminders: platform.reminders, subjects: fake.subjects, today: () => today };
  const ana = auditorActor(await plantActiveUser(platform, 'A', 'sub-ana'));

  const plantColleague = async (of: Actor, subject: string) => {
    const user = await registerUser(
      { users: platform.users, roles: platform.roles },
      {
        entityId: of.entityId,
        displayName: subject,
        issuer: testIssuer,
        subject,
        roleIds: [auditorRoleOf(platform, of.entityId)],
      },
    );
    if (!user.ok) throw new Error(user.error);
    return auditorActor({ entityId: of.entityId, userId: user.value.userId });
  };

  const plant = async (actor: Actor, dueOn: string, earlyNoticeDays = 1, title = dueOn) => {
    const audit = fake.plantAudit(actor, `Auditoría ${title}`);
    const scheduled = await scheduleReminder(deps, {
      actor,
      subject: { type: 'audit', id: audit.id },
      dueOn,
      earlyNoticeDays,
    });
    if (!scheduled.ok) throw new Error(scheduled.error);
    return scheduled.value;
  };

  const noticesOn = (on: string, actor: Actor = ana) => {
    today = on;
    return listReminderNotices(deps, { actor });
  };

  return { platform, ana, plant, plantColleague, noticesOn };
}

describe('listReminderNotices', () => {
  it.each([
    ['before the window', '2026-12-15', 1, '2026-12-13', null],
    ['entering the window with 1 day', '2026-12-15', 1, '2026-12-14', 'upcoming'],
    ['before the window with 2 days', '2026-12-15', 2, '2026-12-12', null],
    ['entering the window with 2 days', '2026-12-15', 2, '2026-12-13', 'upcoming'],
    ['inside the window with 2 days', '2026-12-15', 2, '2026-12-14', 'upcoming'],
    ['on the due date', '2026-12-15', 1, '2026-12-15', 'due_today'],
    ['the day after', '2026-12-15', 1, '2026-12-16', 'overdue'],
    ['a month after', '2026-12-15', 2, '2027-01-15', 'overdue'],
    ['across a month', '2027-03-01', 2, '2027-02-27', 'upcoming'],
    ['across a month, before the window', '2027-03-01', 2, '2027-02-26', null],
    ['across a year', '2027-01-01', 2, '2026-12-30', 'upcoming'],
    ['across a year, before the window', '2027-01-01', 2, '2026-12-29', null],
    ['across February 29', '2028-03-01', 1, '2028-02-29', 'upcoming'],
    ['across February 29, before the window', '2028-03-01', 1, '2028-02-28', null],
    ['across February 29 with 2 days', '2028-03-01', 2, '2028-02-28', 'upcoming'],
    ['due on February 29, the day after', '2028-02-29', 1, '2028-03-01', 'overdue'],
  ])(
    'notices %s (due %s, %i days early, today %s) as %s',
    async (_case, dueOn, earlyNoticeDays, today, notice) => {
      const { ana, plant, noticesOn } = await setup();
      await plant(ana, dueOn, earlyNoticeDays);

      const notices = await noticesOn(today);

      expect(notices.map((n) => n.notice)).toEqual(notice ? [notice] : []);
    },
  );

  it('returns the reminder with its notice, overdue first and then by due date', async () => {
    const { ana, plant, noticesOn } = await setup();
    const upcoming = await plant(ana, '2026-12-10', 1, 'próxima');
    const overdueLater = await plant(ana, '2026-12-05', 1, 'vencida hace poco');
    await plant(ana, '2026-12-20', 1, 'sin aviso');
    const dueToday = await plant(ana, '2026-12-09', 1, 'hoy');
    const overdueEarlier = await plant(ana, '2026-11-30', 1, 'vencida hace tiempo');

    const notices = await noticesOn('2026-12-09');

    expect(notices).toEqual([
      { ...overdueEarlier, notice: 'overdue' },
      { ...overdueLater, notice: 'overdue' },
      { ...dueToday, notice: 'due_today' },
      { ...upcoming, notice: 'upcoming' },
    ]);
    expect(notices[0]?.subjectLabel).toBe('Auditoría vencida hace tiempo');
  });

  it('leaves out the reminders of another user and of another entity', async () => {
    const { platform, ana, plant, plantColleague, noticesOn } = await setup();
    const bea = await plantColleague(ana, 'sub-bea');
    const carla = auditorActor(await plantActiveUser(platform, 'B', 'sub-carla'));
    const own = await plant(ana, '2026-12-09');
    await plant(bea, '2026-12-09');
    await plant(carla, '2026-12-09');

    expect(await noticesOn('2026-12-09')).toEqual([{ ...own, notice: 'due_today' }]);
  });
});
