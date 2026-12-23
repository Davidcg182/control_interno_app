import type { ModuleCatalog } from './module-catalog.ts';

// The operators' own entity: a fixed id, so nobody has to look it up without an entity context.
export const operatorEntityId = '00000000-0000-7000-8000-0000000000ff';
export const operatorEntityName = 'Plataforma';

// What tells the operator role apart: role names are never compared.
export const operatorAccess = 'operator:access';

// Reserved capabilities reach across entities: stored in a role of any other one, they grant nothing.
export const isCapabilityAllowedIn = (
  entityId: string,
  capability: string,
  catalogs: readonly ModuleCatalog[],
): boolean =>
  entityId === operatorEntityId ||
  !catalogs.some((catalog) => catalog.operatorOnly?.includes(capability));
