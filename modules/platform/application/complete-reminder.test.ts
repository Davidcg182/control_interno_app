import { describe, expect, it } from 'vitest';
import { completeReminder } from './complete-reminder.ts';
import { listReminderNotices } from './list-reminder-notices.ts';
import { plantReminders } from './testing/reminder-fixture.ts';

describe('completeReminder', () => {
  it('deletes the reminder, so its notice is gone', async () => {
    const { platform, deps, ana, ofAna } = await plantReminders();

    await completeReminder(deps, { actor: ana, subject: ofAna.subject });

    expect(
      await listReminderNotices({ ...deps, today: () => '2026-12-15' }, { actor: ana }),
    ).toEqual([]);
    expect(platform.store.reminders.map((r) => r.id)).not.toContain(ofAna.reminder.id);
  });

  it('completes twice without failing', async () => {
    const { deps, ana, ofAna } = await plantReminders();

    await completeReminder(deps, { actor: ana, subject: ofAna.subject });

    await expect(
      completeReminder(deps, { actor: ana, subject: ofAna.subject }),
    ).resolves.toBeUndefined();
  });

  it('leaves the reminder of another user untouched', async () => {
    const { platform, deps, ana, ofBea } = await plantReminders();

    await completeReminder(deps, { actor: ana, subject: ofBea.subject });

    expect(platform.store.reminders.map((r) => r.id)).toContain(ofBea.reminder.id);
  });
});
