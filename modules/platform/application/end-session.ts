import { newId } from '@app/kernel/id';
import { isWellFormedSessionToken } from '../domain/session.ts';
import type { ActivityLog, SessionStore } from './ports.ts';
import { recordActivity } from './record-activity.ts';

export async function endSession(
  deps: { sessions: SessionStore; activityLog: ActivityLog },
  input: { token: string; correlationId?: string },
): Promise<void> {
  if (!isWellFormedSessionToken(input.token)) return;
  const session = await deps.sessions.findByToken(input.token);
  if (!session) return;
  await deps.sessions.remove(session.entityId, session.id);
  await recordActivity(deps, {
    id: newId(),
    entityId: session.entityId,
    recordedBy: session.userId,
    origin: 'user',
    action: 'platform:session:ended',
    subject: { type: 'session', id: session.id },
    ...(input.correlationId === undefined ? {} : { correlationId: input.correlationId }),
  });
}
