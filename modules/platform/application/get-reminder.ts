import { err, ok, type Result } from '@app/kernel/result';
import type { ReminderSubject } from '../domain/reminder.ts';
import type { Actor } from './actor.ts';
import type { ReminderRepository, ReminderView } from './ports.ts';

export async function getReminder(
  deps: { reminders: ReminderRepository },
  input: { actor: Actor; subject: ReminderSubject },
): Promise<Result<ReminderView, 'not_found'>> {
  const { entityId, userId } = input.actor;
  const found = await deps.reminders.find(entityId, userId, input.subject);
  return found ? ok(found) : err('not_found');
}
