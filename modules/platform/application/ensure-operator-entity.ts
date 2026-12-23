import type { ModuleCatalog } from '../domain/module-catalog.ts';
import { Entity } from '../domain/entity.ts';
import { operatorEntityId, operatorEntityName } from '../domain/operator.ts';
import type { EntityRepository } from './ports.ts';
import { defaultRolesOf, type RoleTemplate } from './provision-entity.ts';

export async function ensureOperatorEntity(deps: {
  entities: EntityRepository;
  catalogs: readonly ModuleCatalog[];
  operatorRole: RoleTemplate;
}): Promise<void> {
  const entity = Entity.create({ id: operatorEntityId, name: operatorEntityName });
  if (!entity.ok) throw new Error(entity.error);
  const roles = defaultRolesOf({ ...deps, defaultRoles: [deps.operatorRole] }, operatorEntityId);
  // Its id is fixed and it is provisioned whole or not at all: already_provisioned is success too.
  await deps.entities.provision(entity.value, roles);
}
