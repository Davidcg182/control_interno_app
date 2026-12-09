import { compareDates } from '../domain/calendar-date.ts';
import { noticeFor, type ReminderNotice } from '../domain/reminder.ts';
import type { Actor } from './actor.ts';
import type { ReminderRepository, ReminderView } from './ports.ts';

export type ReminderNoticeView = ReminderView & { readonly notice: ReminderNotice };

const maxReminders = 200;

// Overdue ones end up first because their due date is the earliest.
export async function listReminderNotices(
  deps: { reminders: ReminderRepository; today: () => string },
  input: { actor: Actor },
): Promise<ReminderNoticeView[]> {
  const { entityId, userId } = input.actor;
  const today = deps.today();
  const reminders = await deps.reminders.listForUser(entityId, userId, maxReminders);
  return reminders
    .flatMap((reminder) => {
      const notice = noticeFor(reminder, today);
      return notice ? [{ ...reminder, notice }] : [];
    })
    .sort((a, b) => compareDates(a.dueOn, b.dueOn));
}
