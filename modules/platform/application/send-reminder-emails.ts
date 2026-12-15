import { newId } from '@app/kernel/id';
import type { ModuleCatalog } from '../domain/module-catalog.ts';
import { noticeFor } from '../domain/reminder.ts';
import { type MailContext, reminderEmail } from './email-messages.ts';
import type {
  EmailDeliveryRepository,
  Mailer,
  ReminderMailQueue,
  ReminderRepository,
  ReminderSubjects,
  RoleRepository,
  UserRepository,
} from './ports.ts';
import { actorOfUser } from './resolve-actor.ts';

export interface ReminderEmailDeps {
  reminderMailQueue: ReminderMailQueue;
  reminders: ReminderRepository;
  users: UserRepository;
  roles: RoleRepository;
  catalogs: readonly ModuleCatalog[];
  subjects: ReminderSubjects;
  emailDeliveries: EmailDeliveryRepository;
  mail: MailContext & { mailer: Mailer };
  today: () => string;
}

type Outcome = 'sent' | 'failed' | 'skipped';

// Each notice of a due date is claimed once, so running the command again (or twice at the same
// time) sends nothing new and retries only what failed. The queue crosses entities; every read
// after it happens in the reminder's own entity.
async function sendOne(
  deps: ReminderEmailDeps,
  candidate: { entityId: string; reminderId: string },
  today: string,
): Promise<Outcome> {
  const { entityId, reminderId } = candidate;
  const reminder = await deps.reminders.findById(entityId, reminderId);
  if (!reminder) return 'skipped';
  const user = await deps.users.findById(entityId, reminder.userId);
  if (user?.status !== 'active' || !user.email) return 'skipped';
  const actor = await actorOfUser(deps, { entityId, userId: user.id });
  const subject = { type: reminder.subjectType, id: reminder.subjectId };
  // The owner module decides again: someone who lost access gets no email about it.
  const seen = actor && (await deps.subjects.resolve(actor, subject));
  const notice = noticeFor(reminder, today);
  if (!seen || !notice) return 'skipped';
  const claim = await deps.emailDeliveries.claim({
    kind: 'reminder',
    id: newId(),
    entityId,
    userId: user.id,
    reminderId,
    notice,
    dueOn: reminder.dueOn,
  });
  if (!claim.claimed) return 'skipped';
  const { mailer, ...context } = deps.mail;
  const sent = await mailer.send(
    reminderEmail(context, {
      to: user.email,
      notice,
      subjectLabel: seen.label,
      dueOn: reminder.dueOn,
    }),
  );
  await deps.emailDeliveries.settle(
    entityId,
    claim.id,
    sent.ok ? { status: 'sent' } : { status: 'failed', failureCode: sent.error },
  );
  return sent.ok ? 'sent' : 'failed';
}

export async function sendReminderEmails(
  deps: ReminderEmailDeps,
): Promise<Record<Outcome, number>> {
  const today = deps.today();
  const counts: Record<Outcome, number> = { sent: 0, failed: 0, skipped: 0 };
  for (const candidate of await deps.reminderMailQueue.listDue(today)) {
    counts[await sendOne(deps, candidate, today)] += 1;
  }
  return counts;
}
