import { type Database, withEntityContext } from '@app/database/client';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { ReminderRepository, ReminderSubject, ReminderView } from '../application/index.ts';
import { reminders } from './platform.schema.ts';

const view = {
  id: reminders.id,
  subjectType: reminders.subjectType,
  subjectId: reminders.subjectId,
  subjectLabel: reminders.subjectLabel,
  dueOn: reminders.dueOn,
  earlyNoticeDays: reminders.earlyNoticeDays,
};

const ofUser = (entityId: string, userId: string) =>
  and(eq(reminders.entityId, entityId), eq(reminders.userId, userId));

const ofSubject = (entityId: string, userId: string, subject: ReminderSubject) =>
  and(
    ofUser(entityId, userId),
    eq(reminders.subjectType, subject.type),
    eq(reminders.subjectId, subject.id),
  );

export function createDrizzleReminderRepository(db: Database): ReminderRepository {
  return {
    save: (reminder) =>
      withEntityContext(db, reminder.entityId, async (tx) => {
        const { id, entityId, userId, subject, subjectLabel, dueOn, earlyNoticeDays } = reminder;
        await tx
          .insert(reminders)
          .values({
            id,
            entityId,
            userId,
            subjectType: subject.type,
            subjectId: subject.id,
            subjectLabel,
            dueOn,
            earlyNoticeDays,
          })
          .onConflictDoUpdate({
            target: [
              reminders.entityId,
              reminders.userId,
              reminders.subjectType,
              reminders.subjectId,
            ],
            set: { subjectLabel, dueOn, earlyNoticeDays, updatedAt: sql`now()` },
          });
      }),
    find: (entityId, userId, subject) =>
      withEntityContext(db, entityId, async (tx) => {
        const [found] = await tx
          .select(view)
          .from(reminders)
          .where(ofSubject(entityId, userId, subject));
        return found ?? null;
      }),
    remove: (entityId, userId, subject) =>
      withEntityContext(db, entityId, async (tx) => {
        await tx.delete(reminders).where(ofSubject(entityId, userId, subject));
      }),
    listForUser: (entityId, userId, limit) =>
      withEntityContext(db, entityId, (tx): Promise<ReminderView[]> =>
        tx
          .select(view)
          .from(reminders)
          .where(ofUser(entityId, userId))
          .orderBy(asc(reminders.dueOn))
          .limit(limit),
      ),
    findById: (entityId, reminderId) =>
      withEntityContext(db, entityId, async (tx) => {
        const [found] = await tx
          .select({ ...view, userId: reminders.userId })
          .from(reminders)
          .where(and(eq(reminders.entityId, entityId), eq(reminders.id, reminderId)));
        return found ?? null;
      }),
  };
}
