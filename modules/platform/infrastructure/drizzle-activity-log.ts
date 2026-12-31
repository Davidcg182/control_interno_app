import { type Database, withEntityContext } from '@app/database/client';
import { and, asc, eq } from 'drizzle-orm';
import type { ActivityLog, RecordedActivity } from '../application/index.ts';
import { activityLogEntries } from './platform.schema.ts';

type Row = typeof activityLogEntries.$inferSelect;

const toRecordedActivity = (row: Row): RecordedActivity => ({
  id: row.id,
  entityId: row.entityId,
  recordedBy: row.recordedBy,
  origin: row.origin,
  action: row.action,
  ...(row.subjectType !== null && row.subjectId !== null
    ? { subject: { type: row.subjectType, id: row.subjectId } }
    : {}),
  ...(row.correlationId === null ? {} : { correlationId: row.correlationId }),
  ...(row.details === null ? {} : { details: row.details }),
  occurredAt: row.occurredAt,
});

export function createDrizzleActivityLog(db: Database): ActivityLog {
  return {
    record: async (entry) => {
      const { id, entityId, recordedBy, origin, action, subject, correlationId, details } = entry;
      // occurred_at is left out: the stamp_occurred_at trigger sets it.
      await withEntityContext(db, entityId, (tx) =>
        tx
          .insert(activityLogEntries)
          .values({
            id,
            entityId,
            recordedBy,
            origin,
            action,
            subjectType: subject?.type ?? null,
            subjectId: subject?.id ?? null,
            correlationId: correlationId ?? null,
            details: details ?? null,
          })
          .onConflictDoNothing({ target: activityLogEntries.id }),
      );
    },
    listBySubject: async (entityId, subject) => {
      const rows = await withEntityContext(db, entityId, (tx) =>
        tx
          .select()
          .from(activityLogEntries)
          .where(
            and(
              eq(activityLogEntries.entityId, entityId),
              eq(activityLogEntries.subjectType, subject.type),
              eq(activityLogEntries.subjectId, subject.id),
            ),
          )
          .orderBy(asc(activityLogEntries.occurredAt), asc(activityLogEntries.id)),
      );
      return rows.map(toRecordedActivity);
    },
  };
}
