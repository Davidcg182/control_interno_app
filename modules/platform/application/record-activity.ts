import { ActivityLogEntry, type ActivityLogEntryProps } from '../domain/activity-log-entry.ts';
import type { ActivityLog } from './ports.ts';

export type RecordActivityInput = ActivityLogEntryProps;

export async function recordActivity(
  deps: { activityLog: ActivityLog },
  input: RecordActivityInput,
): Promise<void> {
  await deps.activityLog.record(ActivityLogEntry.record(input));
}
