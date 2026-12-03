import { isWellFormedSessionToken } from '../domain/session.ts';
import type { SessionStore } from './ports.ts';

export async function endSession(
  deps: { sessions: SessionStore },
  input: { token: string },
): Promise<void> {
  if (!isWellFormedSessionToken(input.token)) return;
  const session = await deps.sessions.findByToken(input.token);
  if (session) await deps.sessions.remove(session.entityId, session.id);
}
