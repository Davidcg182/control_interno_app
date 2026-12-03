import { err, ok, type Result } from '@app/kernel/result';
import { isWellFormedSessionToken } from '../domain/session.ts';
import type { Actor } from './actor.ts';
import { resolveActor } from './resolve-actor.ts';
import type { SessionDeps } from './start-session.ts';

// Re-resolves the actor on every request: fresh capabilities, and a disabled user loses access at
// once. A session that can no longer be used is deleted, not left for the purge.
export async function resumeSession(
  deps: SessionDeps,
  input: { token: string },
): Promise<Result<{ actor: Actor; sessionId: string }, 'no_session'>> {
  if (!isWellFormedSessionToken(input.token)) return err('no_session');
  const session = await deps.sessions.findByToken(input.token);
  if (!session) return err('no_session');
  const now = deps.now();
  const actor = session.isExpired(now) ? null : await resolveActor(deps, session);
  if (!actor?.ok) {
    await deps.sessions.remove(session.entityId, session.id);
    return err('no_session');
  }
  if (session.needsTouch(now)) await deps.sessions.touch(session.entityId, session.id, now);
  return ok({ actor: actor.value, sessionId: session.id });
}
