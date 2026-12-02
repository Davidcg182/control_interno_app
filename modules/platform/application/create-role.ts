import { newId } from '@app/kernel/id';
import { ok, type Result } from '@app/kernel/result';
import type { ModuleCatalog } from '../domain/module-catalog.ts';
import { Role, type RoleError } from '../domain/role.ts';
import type { RoleRepository } from './ports.ts';

export async function createRole(
  deps: { roles: RoleRepository; catalogs: readonly ModuleCatalog[] },
  input: { entityId: string; name: string; capabilities: readonly string[] },
): Promise<Result<{ roleId: string }, RoleError | 'duplicate_role_name'>> {
  const role = Role.create({ ...input, id: newId() }, deps.catalogs);
  if (!role.ok) return role;
  const saved = await deps.roles.save(role.value);
  if (!saved.ok) return saved;
  return ok({ roleId: role.value.id });
}
