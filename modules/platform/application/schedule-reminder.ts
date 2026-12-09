import { newId } from '@app/kernel/id';
import { err, type Result } from '@app/kernel/result';
import { Reminder, type ReminderError, type ReminderSubject } from '../domain/reminder.ts';
import type { Actor } from './actor.ts';
import type { ReminderRepository, ReminderSubjects, ReminderView } from './ports.ts';

export interface ReminderDeps {
  reminders: ReminderRepository;
  subjects: ReminderSubjects;
  today: () => string;
}

export async function scheduleReminder(
  deps: ReminderDeps,
  input: { actor: Actor; subject: ReminderSubject; dueOn: string; earlyNoticeDays: number },
): Promise<Result<ReminderView, 'not_found' | ReminderError>> {
  const { actor, subject } = input;
  const resolved = await deps.subjects.resolve(actor, subject);
  if (!resolved) return err('not_found');
  const reminder = Reminder.schedule({
    id: newId(),
    entityId: actor.entityId,
    userId: actor.userId,
    subject,
    subjectLabel: resolved.label,
    dueOn: input.dueOn,
    earlyNoticeDays: input.earlyNoticeDays,
    today: deps.today(),
  });
  if (!reminder.ok) return reminder;
  await deps.reminders.save(reminder.value);
  const saved = await deps.reminders.find(actor.entityId, actor.userId, subject);
  if (!saved) throw new Error('Reminder vanished right after its save');
  return { ok: true, value: saved };
}
