import { Capability } from './capability.ts';

// The operators' own entity: a fixed id, so nobody has to look it up without an entity context.
export const operatorEntityId = '00000000-0000-7000-8000-0000000000ff';
export const operatorEntityName = 'Plataforma';

const operatorModule = 'operator';
// What tells the operator role apart: role names are never compared.
export const operatorAccess = `${operatorModule}:access`;

// Operator capabilities reach across entities: stored in a role of any other one, they grant nothing.
export function isCapabilityAllowedIn(entityId: string, text: string): boolean {
  const capability = Capability.parse(text);
  if (!capability.ok) return false;
  return capability.value.module !== operatorModule || entityId === operatorEntityId;
}
