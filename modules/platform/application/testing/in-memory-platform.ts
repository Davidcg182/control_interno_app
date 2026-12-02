import { err, ok } from '@app/kernel/result';
import type { Entity } from '../../domain/entity.ts';
import type { Role } from '../../domain/role.ts';
import type { RoleAssignment } from '../../domain/role-assignment.ts';
import type { User } from '../../domain/user.ts';
import type {
  EntityRepository,
  IdentityDirectory,
  RoleRepository,
  UserRepository,
} from '../ports.ts';
import { provisionEntity } from '../provision-entity.ts';
import { auditorTemplate, testCatalogs } from './catalogs.ts';

export interface StoredIdentity {
  entityId: string;
  userId: string;
  issuer: string;
  subject: string;
}

export interface InMemoryPlatform {
  store: {
    entities: Entity[];
    roles: Role[];
    users: User[];
    identities: StoredIdentity[];
    assignments: RoleAssignment[];
  };
  entities: EntityRepository;
  roles: RoleRepository;
  users: UserRepository;
  identities: IdentityDirectory;
}

// Behaves like the Postgres adapters: reads are scoped to the given entity (as the RLS does),
// role names are unique per entity and (issuer, subject) is unique across entities.
export function createInMemoryPlatform(): InMemoryPlatform {
  const store: InMemoryPlatform['store'] = {
    entities: [],
    roles: [],
    users: [],
    identities: [],
    assignments: [],
  };
  const isLinked = (issuer: string, subject: string) =>
    store.identities.some((i) => i.issuer === issuer && i.subject === subject);

  const entities: EntityRepository = {
    provision: (entity, defaultRoles) => {
      store.entities.push(entity);
      store.roles.push(...defaultRoles);
      return Promise.resolve();
    },
    exists: (entityId) => Promise.resolve(store.entities.some((e) => e.id === entityId)),
  };

  const roles: RoleRepository = {
    save: (role) => {
      if (store.roles.some((r) => r.entityId === role.entityId && r.name === role.name)) {
        return Promise.resolve(err('duplicate_role_name'));
      }
      store.roles.push(role);
      return Promise.resolve(ok(undefined));
    },
    findExistingIds: (entityId, roleIds) =>
      Promise.resolve(
        store.roles
          .filter((r) => r.entityId === entityId && roleIds.includes(r.id))
          .map((r) => r.id),
      ),
    capabilitiesOfUser: (entityId, userId) => {
      const roleIds = store.assignments
        .filter((a) => a.entityId === entityId && a.userId === userId)
        .map((a) => a.roleId);
      return Promise.resolve(
        store.roles
          .filter((r) => r.entityId === entityId && roleIds.includes(r.id))
          .flatMap((r) => r.capabilities.map(String)),
      );
    },
  };

  const users: UserRepository = {
    register: (user, identity, roleIds) => {
      if (isLinked(identity.issuer, identity.subject)) {
        return Promise.resolve(err('identity_already_linked'));
      }
      store.users.push(user);
      const { issuer, subject } = identity;
      store.identities.push({ entityId: user.entityId, userId: user.id, issuer, subject });
      store.assignments.push(
        ...roleIds.map((roleId) => ({ entityId: user.entityId, userId: user.id, roleId })),
      );
      return Promise.resolve(ok(undefined));
    },
    linkIdentity: (entityId, userId, identity) => {
      if (isLinked(identity.issuer, identity.subject)) {
        return Promise.resolve(err('identity_already_linked'));
      }
      const { issuer, subject } = identity;
      store.identities.push({ entityId, userId, issuer, subject });
      return Promise.resolve(ok(undefined));
    },
    findById: (entityId, userId) =>
      Promise.resolve(store.users.find((u) => u.entityId === entityId && u.id === userId) ?? null),
    updateStatus: (user) => {
      store.users = store.users.map((u) =>
        u.entityId === user.entityId && u.id === user.id ? user : u,
      );
      return Promise.resolve();
    },
  };

  const identities: IdentityDirectory = {
    resolve: (issuer, subject) => {
      const identity = store.identities.find((i) => i.issuer === issuer && i.subject === subject);
      const user = store.users.find((u) => u.id === identity?.userId);
      if (!identity || user?.status !== 'active') return Promise.resolve(null);
      return Promise.resolve({ userId: identity.userId, entityId: identity.entityId });
    },
  };

  return { store, entities, roles, users, identities };
}

export async function plantEntity(platform: InMemoryPlatform, name: string): Promise<string> {
  const result = await provisionEntity(
    { entities: platform.entities, catalogs: testCatalogs, defaultRoles: [auditorTemplate] },
    { name },
  );
  if (!result.ok) throw new Error(result.error);
  return result.value.entityId;
}

export function auditorRoleOf(platform: InMemoryPlatform, entityId: string): string {
  const role = platform.store.roles.find((r) => r.entityId === entityId && r.name === 'Auditor');
  if (!role) throw new Error(`Entity ${entityId} has no Auditor role`);
  return role.id;
}
