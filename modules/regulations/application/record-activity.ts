import type { RegulationsActor } from './actor.ts';
import type { RegulationsActivity, RegulationsActivityLog } from './ports.ts';

// The entry id is stable across retries of the same action, so a retry completes a missing entry
// and never repeats one.
export const recordActivity = (
  activityLog: RegulationsActivityLog,
  actor: RegulationsActor,
  entry: Pick<RegulationsActivity, 'id' | 'action' | 'subject'> & {
    correlationId?: string | undefined;
  },
): Promise<void> =>
  activityLog.record({
    id: entry.id,
    entityId: actor.entityId,
    recordedBy: actor.userId,
    origin: 'user',
    action: entry.action,
    subject: entry.subject,
    ...(entry.correlationId === undefined ? {} : { correlationId: entry.correlationId }),
  });
