import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { scheduleReminder } from './schedule-reminder.ts';
import { auditorActor, createFakeReminderSubjects } from './testing/fake-reminder-subjects.ts';
import { createInMemoryPlatform } from './testing/in-memory-platform.ts';
import { plantActiveUser } from './testing/sessions.ts';

const today = '2026-12-09';

async function setup() {
  const platform = createInMemoryPlatform();
  const fake = createFakeReminderSubjects();
  const ana = auditorActor(await plantActiveUser(platform, 'A', 'sub-ana'));
  const audit = fake.plantAudit(ana, 'Auditoría al proceso de contratación');
  const deps = { reminders: platform.reminders, subjects: fake.subjects, today: () => today };
  const schedule = (input: { dueOn: string; earlyNoticeDays: number; subjectId?: string }) =>
    scheduleReminder(deps, {
      actor: ana,
      subject: { type: 'audit', id: input.subjectId ?? audit.id },
      dueOn: input.dueOn,
      earlyNoticeDays: input.earlyNoticeDays,
    });
  return { platform, ana, audit, schedule };
}

describe('scheduleReminder', () => {
  it.each([1, 2])(
    'schedules the reminder with %i days of early notice and the label of the subject',
    async (earlyNoticeDays) => {
      const { platform, audit, schedule } = await setup();

      const scheduled = await schedule({ dueOn: '2026-12-15', earlyNoticeDays });

      expect(scheduled).toEqual({
        ok: true,
        value: {
          id: expect.any(String) as unknown,
          subjectType: 'audit',
          subjectId: audit.id,
          subjectLabel: 'Auditoría al proceso de contratación',
          dueOn: '2026-12-15',
          earlyNoticeDays,
        },
      });
      expect(platform.store.reminders).toHaveLength(1);
    },
  );

  it('accepts tomorrow as the due date', async () => {
    const { schedule } = await setup();

    expect((await schedule({ dueOn: '2026-12-10', earlyNoticeDays: 1 })).ok).toBe(true);
  });

  it('reschedules the same subject: one reminder, same id, new values', async () => {
    const { platform, schedule } = await setup();
    const first = await schedule({ dueOn: '2026-12-15', earlyNoticeDays: 1 });

    const second = await schedule({ dueOn: '2027-01-20', earlyNoticeDays: 2 });

    expect(second.ok && first.ok && second.value.id === first.value.id).toBe(true);
    expect(second).toMatchObject({ value: { dueOn: '2027-01-20', earlyNoticeDays: 2 } });
    expect(platform.store.reminders).toHaveLength(1);
  });

  it.each([
    ['today', today, 1, 'due_date_not_in_future'],
    ['yesterday', '2026-12-08', 1, 'due_date_not_in_future'],
    ['a day that does not exist', '2026-02-30', 1, 'invalid_due_date'],
    ['a text that is not a date', '15/12/2026', 1, 'invalid_due_date'],
    ['3 days of early notice', '2026-12-15', 3, 'invalid_early_notice_days'],
    ['0 days of early notice', '2026-12-15', 0, 'invalid_early_notice_days'],
  ])('rejects %s and stores nothing', async (_case, dueOn, earlyNoticeDays, error) => {
    const { platform, schedule } = await setup();

    expect(await schedule({ dueOn, earlyNoticeDays })).toEqual({ ok: false, error });
    expect(platform.store.reminders).toEqual([]);
  });

  it('answers not_found for a subject the port does not resolve and stores nothing', async () => {
    const { platform, schedule } = await setup();

    const scheduled = await schedule({
      dueOn: '2026-12-15',
      earlyNoticeDays: 1,
      subjectId: newId(),
    });

    expect(scheduled).toEqual({ ok: false, error: 'not_found' });
    expect(platform.store.reminders).toEqual([]);
  });
});
