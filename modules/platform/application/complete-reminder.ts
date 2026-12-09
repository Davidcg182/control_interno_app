import type { ReminderSubject } from '../domain/reminder.ts';
import type { Actor } from './actor.ts';
import type { ReminderRepository } from './ports.ts';

// Completing deletes the reminder: it is a personal note, not business data with a history.
export async function completeReminder(
  deps: { reminders: ReminderRepository },
  input: { actor: Actor; subject: ReminderSubject },
): Promise<void> {
  const { entityId, userId } = input.actor;
  await deps.reminders.remove(entityId, userId, input.subject);
}
