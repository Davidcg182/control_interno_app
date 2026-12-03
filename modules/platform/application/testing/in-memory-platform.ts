import { createHash, randomBytes } from 'node:crypto';
import { err, ok } from '@app/kernel/result';
import type { RecordedActivity } from '../../domain/activity-log-entry.ts';
import type { Entity } from '../../domain/entity.ts';
import type { Role } from '../../domain/role.ts';
import type { RoleAssignment } from '../../domain/role-assignment.ts';
import type { Session } from '../../domain/session.ts';
import type { User } from '../../domain/user.ts';
import type {
  ActivityLog,
  EntityRepository,
  IdentityDirectory,
  RoleRepository,
  SessionStore,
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

export interface StoredSession {
  tokenHash: string;
  session: Session;
}

export interface InMemoryPlatform {
  store: {
    entities: Entity[];
    roles: Role[];
    users: User[];
    identities: StoredIdentity[];
    assignments: RoleAssignment[];
    sessions: StoredSession[];
    activityEntries: RecordedActivity[];
  };
  entities: EntityRepository;
  roles: RoleRepository;
  users: UserRepository;
  identities: IdentityDirectory;
  sessions: SessionStore;
  activityLog: ActivityLog;
}

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');

// Behaves like the Postgres adapters: reads are scoped to the given entity (as the RLS does),
// role names are unique per entity, (issuer, subject) is unique across entities and an activity
// entry must be recorded by a user of its entity (the composite foreign key).
export function createInMemoryPlatform(
  options: { now: () => Date } = { now: () => new Date() },
): InMemoryPlatform {
  const store: InMemoryPlatform['store'] = {
    entities: [],
    roles: [],
    users: [],
    identities: [],
    assignments: [],
    sessions: [],
    activityEntries: [],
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
    findIdByName: (entityId, name) =>
      Promise.resolve(
        store.roles.find((r) => r.entityId === entityId && r.name === name)?.id ?? null,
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

  const isTarget = (entityId: string, sessionId: string) => (stored: StoredSession) =>
    stored.session.entityId === entityId && stored.session.id === sessionId;

  const sessions: SessionStore = {
    open: (session) => {
      const token = randomBytes(32).toString('base64url');
      store.sessions.push({ tokenHash: hashOf(token), session });
      return Promise.resolve(token);
    },
    findByToken: (token) => {
      const tokenHash = hashOf(token);
      return Promise.resolve(
        store.sessions.find((s) => s.tokenHash === tokenHash)?.session ?? null,
      );
    },
    touch: (entityId, sessionId, at) => {
      store.sessions = store.sessions.map((stored) =>
        isTarget(entityId, sessionId)(stored)
          ? { ...stored, session: stored.session.touchedAt(at) }
          : stored,
      );
      return Promise.resolve();
    },
    remove: (entityId, sessionId) => {
      store.sessions = store.sessions.filter((stored) => !isTarget(entityId, sessionId)(stored));
      return Promise.resolve();
    },
    purgeExpired: (idleTimeoutMs) => {
      const now = options.now();
      const expired = (s: Session) =>
        now.getTime() - s.lastSeenAt.getTime() >= idleTimeoutMs || now >= s.expiresAt;
      const before = store.sessions.length;
      store.sessions = store.sessions.filter((stored) => !expired(stored.session));
      return Promise.resolve(before - store.sessions.length);
    },
  };

  const activityLog: ActivityLog = {
    record: (entry) => {
      if (!store.users.some((u) => u.entityId === entry.entityId && u.id === entry.recordedBy)) {
        return Promise.reject(new Error('recorded_by is not a user of the entity'));
      }
      if (!store.activityEntries.some((stored) => stored.id === entry.id)) {
        store.activityEntries.push({ ...entry.toProps(), occurredAt: options.now() });
      }
      return Promise.resolve();
    },
    listBySubject: (entityId, subject) =>
      Promise.resolve(
        store.activityEntries.filter(
          (e) =>
            e.entityId === entityId &&
            e.subject?.type === subject.type &&
            e.subject.id === subject.id,
        ),
      ),
  };

  return { store, entities, roles, users, identities, sessions, activityLog };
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
