import { err, ok, type Result } from '@app/kernel/result';
import { Capability } from '../domain/capability.ts';
import { catalogedCapabilities, type ModuleCatalog } from '../domain/module-catalog.ts';
import { isCapabilityAllowedIn } from '../domain/operator.ts';
import type { Actor } from './actor.ts';
import type { IdentityDirectory, RoleRepository, UserRepository } from './ports.ts';

type ActorDeps = {
  users: UserRepository;
  roles: RoleRepository;
  catalogs: readonly ModuleCatalog[];
};

// Whatever the user's status: callers decide who may act (sign-in only resolves active users).
export async function actorOfUser(
  deps: ActorDeps,
  ids: { entityId: string; userId: string },
): Promise<Actor | null> {
  const { entityId, userId } = ids;
  const user = await deps.users.findById(entityId, userId);
  if (!user) return null;
  const known = catalogedCapabilities(deps.catalogs);
  const stored = await deps.roles.capabilitiesOfUser(entityId, userId);
  // A capability dropped from the catalog may linger in stored roles: it grants nothing.
  const capabilities = [...new Set(stored)]
    .filter((c) => known.has(c) && isCapabilityAllowedIn(entityId, c, deps.catalogs))
    .sort();
  const modules = capabilities.flatMap((text) => {
    const capability = Capability.parse(text);
    return capability.ok && capability.value.isModuleAccess ? [capability.value.module] : [];
  });
  return { userId, entityId, displayName: user.displayName, capabilities, modules };
}

// The issuer and subject must come from an already validated token (the API does that).
export async function resolveActor(
  deps: ActorDeps & { identities: IdentityDirectory },
  input: { issuer: string; subject: string },
): Promise<Result<Actor, 'unknown_identity'>> {
  const found = await deps.identities.resolve(input.issuer, input.subject);
  if (!found) return err('unknown_identity');
  const actor = await actorOfUser(deps, found);
  return actor ? ok(actor) : err('unknown_identity');
}
