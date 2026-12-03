import { sessionPolicy } from '../domain/session.ts';
import type { SessionStore } from './ports.ts';

export const purgeExpiredSessions = (deps: { sessions: SessionStore }): Promise<number> =>
  deps.sessions.purgeExpired(sessionPolicy.idleTimeoutMs);
