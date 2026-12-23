import { newId } from '@app/kernel/id';
import { ok, type Result } from '@app/kernel/result';
import { Entity } from '../domain/entity.ts';
import type { ModuleCatalog } from '../domain/module-catalog.ts';
import { Role } from '../domain/role.ts';
import type { EntityRepository } from './ports.ts';

export interface RoleTemplate {
  readonly name: string;
  readonly capabilities: readonly string[];
}

export async function provisionEntity(
  deps: {
    entities: EntityRepository;
    catalogs: readonly ModuleCatalog[];
    defaultRoles: readonly RoleTemplate[];
  },
  input: { name: string; entityId?: string },
): Promise<Result<{ entityId: string }, 'empty_name'>> {
  const entity = Entity.create({ id: input.entityId ?? newId(), name: input.name });
  if (!entity.ok) return entity;
  const provisioned = await deps.entities.provision(
    entity.value,
    defaultRolesOf(deps, entity.value.id),
  );
  if (!provisioned.ok) throw new Error(`Entity ${entity.value.id} rejected: ${provisioned.error}`);
  return ok({ entityId: entity.value.id });
}

export function defaultRolesOf(
  deps: { catalogs: readonly ModuleCatalog[]; defaultRoles: readonly RoleTemplate[] },
  entityId: string,
): Role[] {
  return deps.defaultRoles.map((template) => {
    const role = Role.create({ ...template, id: newId(), entityId }, deps.catalogs);
    // Templates come from the composition root: a bad one is a wiring bug, not a user error.
    if (!role.ok) throw new Error(`Default role ${template.name} is invalid: ${role.error}`);
    return role.value;
  });
}
