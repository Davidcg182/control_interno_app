import { newId } from '@app/kernel/id';
import { ok, type Result } from '@app/kernel/result';
import type { ModuleCatalog } from '../domain/module-catalog.ts';
import { Session } from '../domain/session.ts';
import type { Actor } from './actor.ts';
import type {
  ActivityLog,
  IdentityDirectory,
  RoleRepository,
  SessionStore,
  UserRepository,
} from './ports.ts';
import { recordActivity } from './record-activity.ts';
import { resolveActor } from './resolve-actor.ts';

export interface SessionDeps {
  identities: IdentityDirectory;
  users: UserRepository;
  roles: RoleRepository;
  catalogs: readonly ModuleCatalog[];
  sessions: SessionStore;
  activityLog: ActivityLog;
  now: () => Date;
}

// The issuer and subject must come from a completed OIDC login (the API's IdentityProvider).
// If the activity log fails the login fails: the session left without a cookie expires on its own.
export async function startSession(
  deps: SessionDeps,
  input: { issuer: string; subject: string; correlationId?: string },
): Promise<Result<{ token: string; actor: Actor }, 'unknown_identity'>> {
  const { issuer, subject, correlationId } = input;
  const actor = await resolveActor(deps, { issuer, subject });
  if (!actor.ok) return actor;
  const { userId, entityId } = actor.value;
  const session = Session.start({ id: newId(), entityId, userId, issuer, subject }, deps.now());
  const token = await deps.sessions.open(session);
  await recordActivity(deps, {
    id: newId(),
    entityId,
    recordedBy: userId,
    origin: 'user',
    action: 'platform:session:started',
    subject: { type: 'session', id: session.id },
    ...(correlationId === undefined ? {} : { correlationId }),
  });
  return ok({ token, actor: actor.value });
}
