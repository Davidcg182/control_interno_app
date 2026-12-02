import type { EntityTransaction } from '@app/database/client';
import type { Role } from '../domain/role.ts';
import { roleCapabilities, roles } from './platform.schema.ts';

export async function insertRole(tx: EntityTransaction, role: Role): Promise<void> {
  await tx.insert(roles).values({ id: role.id, entityId: role.entityId, name: role.name });
  if (role.capabilities.length === 0) return;
  await tx.insert(roleCapabilities).values(
    role.capabilities.map((capability) => ({
      roleId: role.id,
      entityId: role.entityId,
      capability: capability.toString(),
    })),
  );
}
