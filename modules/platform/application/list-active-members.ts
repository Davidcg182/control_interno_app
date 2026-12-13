import type { ModuleCatalog } from '../domain/module-catalog.ts';
import type { RoleRepository, TeamRepository } from './ports.ts';
import { capabilitiesOfRole, catalogedRoles } from './team-support.ts';

export interface ActiveMember {
  userId: string;
  displayName: string;
  capabilities: string[];
}

// What another module needs to pick people, with no authorization of its own: the caller has
// already decided who may ask.
export async function listActiveMembers(
  deps: { team: TeamRepository; roles: RoleRepository; catalogs: readonly ModuleCatalog[] },
  input: { entityId: string },
): Promise<ActiveMember[]> {
  const roles = await catalogedRoles(deps, input.entityId);
  const members = await deps.team.list(input.entityId);
  return members
    .filter((member) => member.status === 'active')
    .map(({ userId, displayName, roleId }) => ({
      userId,
      displayName,
      capabilities: [...capabilitiesOfRole(roles, roleId)],
    }));
}
