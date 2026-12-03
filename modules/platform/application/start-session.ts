import { newId } from '@app/kernel/id';
import { ok, type Result } from '@app/kernel/result';
import type { ModuleCatalog } from '../domain/module-catalog.ts';
import { Session } from '../domain/session.ts';
import type { Actor } from './actor.ts';
import type { IdentityDirectory, RoleRepository, SessionStore } from './ports.ts';
import { resolveActor } from './resolve-actor.ts';

export interface SessionDeps {
  identities: IdentityDirectory;
  roles: RoleRepository;
  catalogs: readonly ModuleCatalog[];
  sessions: SessionStore;
  now: () => Date;
}

// The issuer and subject must come from a completed OIDC login (the API's IdentityProvider).
export async function startSession(
  deps: SessionDeps,
  input: { issuer: string; subject: string },
): Promise<Result<{ token: string; actor: Actor }, 'unknown_identity'>> {
  const actor = await resolveActor(deps, input);
  if (!actor.ok) return actor;
  const { userId, entityId } = actor.value;
  const session = Session.start({ id: newId(), entityId, userId, ...input }, deps.now());
  const token = await deps.sessions.open(session);
  return ok({ token, actor: actor.value });
}
