import { err, ok, type Result } from '@app/kernel/result';
import { Capability } from '../domain/capability.ts';
import { catalogedCapabilities, type ModuleCatalog } from '../domain/module-catalog.ts';
import type { Actor } from './actor.ts';
import type { IdentityDirectory, RoleRepository, UserRepository } from './ports.ts';

// The issuer and subject must come from an already validated token (the API does that).
export async function resolveActor(
  deps: {
    identities: IdentityDirectory;
    users: UserRepository;
    roles: RoleRepository;
    catalogs: readonly ModuleCatalog[];
  },
  input: { issuer: string; subject: string },
): Promise<Result<Actor, 'unknown_identity'>> {
  const found = await deps.identities.resolve(input.issuer, input.subject);
  if (!found) return err('unknown_identity');
  const user = await deps.users.findById(found.entityId, found.userId);
  if (!user) return err('unknown_identity');
  const known = catalogedCapabilities(deps.catalogs);
  const stored = await deps.roles.capabilitiesOfUser(found.entityId, found.userId);
  // A capability dropped from the catalog may linger in stored roles: it grants nothing.
  const capabilities = [...new Set(stored)].filter((c) => known.has(c)).sort();
  const modules = capabilities.flatMap((text) => {
    const capability = Capability.parse(text);
    return capability.ok && capability.value.isModuleAccess ? [capability.value.module] : [];
  });
  return ok({ ...found, displayName: user.displayName, capabilities, modules });
}
