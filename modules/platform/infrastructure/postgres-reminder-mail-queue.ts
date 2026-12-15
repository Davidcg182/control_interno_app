import type { Database } from '@app/database/client';
import { sql } from 'drizzle-orm';
import type { ReminderMailQueue } from '../application/index.ts';

// Runs without entity context on purpose: list_due_reminders is the only way across entities.
export function createPostgresReminderMailQueue(db: Database): ReminderMailQueue {
  return {
    listDue: async (today) => {
      const rows = await db.execute<{ entity_id: string; reminder_id: string }>(
        sql`select entity_id, reminder_id from list_due_reminders(${today}::date)`,
        'objects',
      );
      return rows.map((row) => ({ entityId: row.entity_id, reminderId: row.reminder_id }));
    },
  };
}
