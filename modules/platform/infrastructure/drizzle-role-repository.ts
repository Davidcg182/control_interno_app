import { type Database, withEntityContext } from '@app/database/client';
import { err, ok } from '@app/kernel/result';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { RoleRepository } from '../application/index.ts';
import { roleCapabilities, roles, userRoles } from './platform.schema.ts';
import { isUniqueViolation } from './postgres-errors.ts';
import { insertRole } from './role-rows.ts';

export function createDrizzleRoleRepository(db: Database): RoleRepository {
  return {
    save: async (role) => {
      try {
        await withEntityContext(db, role.entityId, (tx) => insertRole(tx, role));
        return ok(undefined);
      } catch (error) {
        if (isUniqueViolation(error, 'roles_entity_name_unique')) return err('duplicate_role_name');
        throw error;
      }
    },
    findExistingIds: async (entityId, roleIds) => {
      if (roleIds.length === 0) return [];
      const rows = await withEntityContext(db, entityId, (tx) =>
        tx
          .select({ id: roles.id })
          .from(roles)
          .where(and(eq(roles.entityId, entityId), inArray(roles.id, [...roleIds]))),
      );
      return rows.map((row) => row.id);
    },
    list: (entityId) =>
      withEntityContext(db, entityId, async (tx) => {
        const rows = await tx
          .select({ id: roles.id, name: roles.name, capability: roleCapabilities.capability })
          .from(roles)
          .leftJoin(
            roleCapabilities,
            and(
              eq(roleCapabilities.roleId, roles.id),
              eq(roleCapabilities.entityId, roles.entityId),
            ),
          )
          .where(eq(roles.entityId, entityId))
          .orderBy(asc(roles.name), asc(roleCapabilities.capability));
        const byId = new Map<string, { id: string; name: string; capabilities: string[] }>();
        for (const { id, name, capability } of rows) {
          const role = byId.get(id) ?? { id, name, capabilities: [] };
          if (capability !== null) role.capabilities.push(capability);
          byId.set(id, role);
        }
        return [...byId.values()];
      }),
    findIdByName: async (entityId, name) => {
      const [row] = await withEntityContext(db, entityId, (tx) =>
        tx
          .select({ id: roles.id })
          .from(roles)
          .where(and(eq(roles.entityId, entityId), eq(roles.name, name))),
      );
      return row?.id ?? null;
    },
    capabilitiesOfUser: async (entityId, userId) => {
      const rows = await withEntityContext(db, entityId, (tx) =>
        tx
          .select({ capability: roleCapabilities.capability })
          .from(userRoles)
          .innerJoin(
            roleCapabilities,
            and(
              eq(roleCapabilities.roleId, userRoles.roleId),
              eq(roleCapabilities.entityId, userRoles.entityId),
            ),
          )
          .where(and(eq(userRoles.entityId, entityId), eq(userRoles.userId, userId))),
      );
      return rows.map((row) => row.capability);
    },
  };
}
