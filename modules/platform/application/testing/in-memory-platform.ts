import { createHash, randomBytes } from 'node:crypto';
import { err, ok } from '@app/kernel/result';
import type { RecordedActivity } from '../../domain/activity-log-entry.ts';
import {
  type DeliveryFailure,
  type EmailStatus,
  isStaleClaim,
} from '../../domain/email-delivery.ts';
import type { Entity } from '../../domain/entity.ts';
import type { EntityStatusChange } from '../../domain/entity-status.ts';
import { ExternalIdentity } from '../../domain/external-identity.ts';
import type { IdempotencyKey } from '../../domain/idempotency-key.ts';
import {
  noticeFor,
  type ReminderNotice,
  type ReminderProps,
  type ReminderSubject,
} from '../../domain/reminder.ts';
import type { Role } from '../../domain/role.ts';
import type { RoleAssignment } from '../../domain/role-assignment.ts';
import type { Session } from '../../domain/session.ts';
import { User } from '../../domain/user.ts';
import { isInvitationLive } from '../../domain/invitation.ts';
import type {
  ActivityLog,
  EmailDeliveryDraft,
  EmailDeliveryRepository,
  EntityDirectory,
  EntityRepository,
  IdempotencyKeyStore,
  IdentityDirectory,
  InvitationDirectory,
  ReminderMailQueue,
  ReminderRepository,
  ReminderView,
  RoleRepository,
  SessionStore,
  TeamMember,
  TeamRepository,
  UserRepository,
} from '../ports.ts';
import { provisionEntity } from '../provision-entity.ts';
import { testCatalogs, testRoleTemplates } from './catalogs.ts';

export interface StoredIdentity {
  entityId: string;
  userId: string;
  issuer: string;
  subject: string;
}

export interface StoredEmailDelivery {
  id: string;
  entityId: string;
  userId: string;
  kind: EmailDeliveryDraft['kind'];
  status: EmailStatus;
  reminder: { reminderId: string; notice: ReminderNotice; dueOn: string } | null;
  failureCode: DeliveryFailure | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface StoredSession {
  tokenHash: string;
  session: Session;
}

export interface InMemoryPlatform {
  store: {
    entities: Entity[];
    // When each entity row was written: the database's created_at.
    provisionedAt: Map<string, Date>;
    entityStatusChanges: EntityStatusChange[];
    roles: Role[];
    users: User[];
    // When each user row was written: the database's created_at.
    registeredAt: Map<string, Date>;
    identities: StoredIdentity[];
    assignments: RoleAssignment[];
    sessions: StoredSession[];
    activityEntries: RecordedActivity[];
    idempotencyKeys: { key: IdempotencyKey; createdAt: Date }[];
    reminders: ReminderProps[];
    emailDeliveries: StoredEmailDelivery[];
  };
  entities: EntityRepository;
  entityDirectory: EntityDirectory;
  roles: RoleRepository;
  users: UserRepository;
  identities: IdentityDirectory;
  team: TeamRepository;
  invitations: InvitationDirectory;
  sessions: SessionStore;
  activityLog: ActivityLog;
  idempotencyKeys: IdempotencyKeyStore;
  reminders: ReminderRepository;
  emailDeliveries: EmailDeliveryRepository;
  reminderMailQueue: ReminderMailQueue;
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
    provisionedAt: new Map(),
    entityStatusChanges: [],
    roles: [],
    users: [],
    registeredAt: new Map(),
    identities: [],
    assignments: [],
    sessions: [],
    activityEntries: [],
    idempotencyKeys: [],
    reminders: [],
    emailDeliveries: [],
  };
  const isLinked = (issuer: string, subject: string) =>
    store.identities.some((i) => i.issuer === issuer && i.subject === subject);

  const holderOf = (email: string | null) =>
    email === null ? undefined : store.users.find((u) => u.email === email);
  const insertUser = (user: User, roleId: string | null) => {
    store.users.push(user);
    store.registeredAt.set(user.id, options.now());
    if (roleId !== null) {
      store.assignments.push({ entityId: user.entityId, userId: user.id, roleId });
    }
  };
  const dropIdentity = (userId: string, issuer?: string) => {
    store.identities = store.identities.filter(
      (i) => i.userId !== userId || (issuer !== undefined && i.issuer !== issuer),
    );
  };
  // Like the cascading foreign key of email_deliveries.
  const removeUser = (userId: string) => {
    store.users = store.users.filter((u) => u.id !== userId);
    store.assignments = store.assignments.filter((a) => a.userId !== userId);
    dropIdentity(userId);
    store.emailDeliveries = store.emailDeliveries.filter((d) => d.userId !== userId);
  };
  const replaceUser = (
    userId: string,
    changes: Partial<Pick<User, 'status' | 'invitationExpiresAt'>>,
  ) => {
    store.users = store.users.map((u) => {
      if (u.id !== userId) return u;
      const { id, entityId, displayName, email, status, invitationExpiresAt } = u;
      return User.restore({
        id,
        entityId,
        displayName,
        email,
        status,
        invitationExpiresAt,
        ...changes,
      });
    });
  };
  const isExpiredInvitation = (user: User) =>
    user.status === 'invited' &&
    user.invitationExpiresAt !== null &&
    !isInvitationLive(user.invitationExpiresAt, options.now());

  const lastChangeOf = (entityId: string) =>
    store.entityStatusChanges.findLast((change) => change.entityId === entityId) ?? null;
  const currentStatusOf = (entityId: string) => lastChangeOf(entityId)?.status ?? 'active';
  const isOpen = (entityId: string) => currentStatusOf(entityId) === 'active';

  const entities: EntityRepository = {
    provision: (entity, defaultRoles, firstInvitee) => {
      if (store.entities.some((e) => e.id === entity.id)) {
        return Promise.resolve(err('already_provisioned'));
      }
      if (holderOf(firstInvitee?.user.email ?? null)) {
        return Promise.resolve(err('email_already_registered'));
      }
      store.entities.push(entity);
      store.provisionedAt.set(entity.id, options.now());
      store.roles.push(...defaultRoles);
      if (firstInvitee) insertUser(firstInvitee.user, firstInvitee.roleId);
      return Promise.resolve(ok(undefined));
    },
    exists: (entityId) => Promise.resolve(store.entities.some((e) => e.id === entityId)),
    nameOf: (entityId) =>
      Promise.resolve(store.entities.find((e) => e.id === entityId)?.name ?? null),
    statusOf: (entityId) =>
      Promise.resolve(
        store.entities.some((e) => e.id === entityId) ? currentStatusOf(entityId) : null,
      ),
    setStatus: (change) => {
      if (change.status !== currentStatusOf(change.entityId)) {
        store.entityStatusChanges.push({ ...change, changedAt: options.now() });
      }
      return Promise.resolve(lastChangeOf(change.entityId));
    },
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
    list: (entityId) =>
      Promise.resolve(
        store.roles
          .filter((r) => r.entityId === entityId)
          .map((r) => ({ id: r.id, name: r.name, capabilities: r.capabilities.map(String) })),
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
    register: (user, identity, roleId) => {
      if (holderOf(user.email)) return Promise.resolve(err('email_already_registered'));
      if (isLinked(identity.issuer, identity.subject)) {
        return Promise.resolve(err('identity_already_linked'));
      }
      insertUser(user, roleId);
      const { issuer, subject } = identity;
      store.identities.push({ entityId: user.entityId, userId: user.id, issuer, subject });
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
    identityOf: (entityId, userId, issuer) => {
      const found = store.identities.find(
        (i) => i.entityId === entityId && i.userId === userId && i.issuer === issuer,
      );
      const identity = found ? ExternalIdentity.create(found) : null;
      return Promise.resolve(identity?.ok ? identity.value : null);
    },
    replaceIdentity: (entityId, userId, { issuer, subject }) => {
      const holder = store.identities.find((i) => i.issuer === issuer && i.subject === subject);
      if (holder && holder.userId !== userId) {
        return Promise.resolve(err('identity_already_linked'));
      }
      dropIdentity(userId, issuer);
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
      if (!identity || user?.status !== 'active' || !isOpen(user.entityId)) {
        return Promise.resolve(null);
      }
      return Promise.resolve({ userId: identity.userId, entityId: identity.entityId });
    },
  };

  const membersOf = (entityId: string): TeamMember[] =>
    store.users
      .filter((u) => u.entityId === entityId)
      .map(({ id, displayName, email, status, invitationExpiresAt }) => ({
        userId: id,
        displayName,
        email,
        status,
        invitationExpiresAt,
        roleId: store.assignments.find((a) => a.userId === id)?.roleId ?? null,
      }));

  const team: TeamRepository = {
    list: (entityId) => Promise.resolve(membersOf(entityId)),
    change: (entityId, decide) => {
      const decided = decide(membersOf(entityId));
      if (!decided.ok) return Promise.resolve(decided);
      const change = decided.value;
      if (change.kind === 'invite') {
        if (holderOf(change.invitee.email)) {
          return Promise.resolve(err('email_already_registered'));
        }
        insertUser(change.invitee, change.roleId);
      } else if (change.kind === 'set_role') {
        store.assignments = [
          ...store.assignments.filter((a) => a.userId !== change.userId),
          { entityId, userId: change.userId, roleId: change.roleId },
        ];
      } else if (change.kind === 'set_status') {
        replaceUser(change.userId, { status: change.status });
      } else if (change.kind === 'revoke') {
        removeUser(change.userId);
      } else if (change.kind === 'renew') {
        const user = store.users.find((u) => u.entityId === entityId && u.id === change.userId);
        if (user?.status === 'invited') {
          replaceUser(change.userId, { invitationExpiresAt: change.expiresAt });
        }
      }
      return Promise.resolve(decided);
    },
    activate: (entityId, userId) => {
      const user = store.users.find((u) => u.entityId === entityId && u.id === userId);
      if (user?.status !== 'invited' || isExpiredInvitation(user)) {
        return Promise.resolve(err('not_pending'));
      }
      replaceUser(userId, { status: 'active', invitationExpiresAt: null });
      return Promise.resolve(ok(undefined));
    },
  };

  const invitations: InvitationDirectory = {
    findPending: ({ issuer, subject }) => {
      const identity = store.identities.find((i) => i.issuer === issuer && i.subject === subject);
      const user = store.users.find((u) => u.id === identity?.userId);
      if (user?.status !== 'invited' || isExpiredInvitation(user) || !isOpen(user.entityId)) {
        return Promise.resolve(null);
      }
      return Promise.resolve({ userId: user.id, entityId: user.entityId });
    },
    releaseExpired: (email) => {
      const user = holderOf(email);
      if (user && isExpiredInvitation(user)) removeUser(user.id);
      return Promise.resolve();
    },
    registeredSince: (email) => {
      const user = holderOf(email);
      if (!user || isExpiredInvitation(user)) return Promise.resolve(null);
      return Promise.resolve(store.registeredAt.get(user.id) ?? null);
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
    removeAllOf: (entityId) => {
      store.sessions = store.sessions.filter(({ session }) => session.entityId !== entityId);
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

  const idempotencyKeys: IdempotencyKeyStore = {
    claim: (key) => {
      const same = (stored: IdempotencyKey) =>
        stored.entityId === key.entityId && stored.userId === key.userId && stored.key === key.key;
      const existing = store.idempotencyKeys.find((stored) => same(stored.key));
      if (existing) return Promise.resolve(existing.key);
      store.idempotencyKeys.push({ key, createdAt: options.now() });
      return Promise.resolve(key);
    },
    purgeOlderThan: (maxAgeMs) => {
      const cutoff = options.now().getTime() - maxAgeMs;
      const before = store.idempotencyKeys.length;
      store.idempotencyKeys = store.idempotencyKeys.filter((s) => s.createdAt.getTime() > cutoff);
      return Promise.resolve(before - store.idempotencyKeys.length);
    },
  };

  const subjectKey = (subject: ReminderSubject) => `${subject.type}:${subject.id}`;
  const isReminderOf =
    (entityId: string, userId: string, subject: ReminderSubject) => (stored: ReminderProps) =>
      stored.entityId === entityId &&
      stored.userId === userId &&
      subjectKey(stored.subject) === subjectKey(subject);
  const viewOf = (r: ReminderProps): ReminderView => ({
    id: r.id,
    subjectType: r.subject.type,
    subjectId: r.subject.id,
    subjectLabel: r.subjectLabel,
    dueOn: r.dueOn,
    earlyNoticeDays: r.earlyNoticeDays,
  });

  const reminders: ReminderRepository = {
    save: (reminder) => {
      if (!store.users.some((u) => u.entityId === reminder.entityId && u.id === reminder.userId)) {
        return Promise.reject(new Error('the reminder user is not a user of the entity'));
      }
      const { id, entityId, userId, subject, subjectLabel, dueOn, earlyNoticeDays } = reminder;
      const props = { id, entityId, userId, subject, subjectLabel, dueOn, earlyNoticeDays };
      const same = isReminderOf(entityId, userId, subject);
      const existing = store.reminders.find(same);
      store.reminders = existing
        ? store.reminders.map((r) => (same(r) ? { ...props, id: existing.id } : r))
        : [...store.reminders, props];
      return Promise.resolve();
    },
    find: (entityId, userId, subject) => {
      const found = store.reminders.find(isReminderOf(entityId, userId, subject));
      return Promise.resolve(found ? viewOf(found) : null);
    },
    remove: (entityId, userId, subject) => {
      const removed = store.reminders.filter(isReminderOf(entityId, userId, subject));
      store.reminders = store.reminders.filter((r) => !isReminderOf(entityId, userId, subject)(r));
      store.emailDeliveries = store.emailDeliveries.filter(
        (d) => !removed.some((r) => r.id === d.reminder?.reminderId),
      );
      return Promise.resolve();
    },
    findById: (entityId, reminderId) => {
      const found = store.reminders.find((r) => r.entityId === entityId && r.id === reminderId);
      return Promise.resolve(found ? { ...viewOf(found), userId: found.userId } : null);
    },
    listForUser: (entityId, userId, limit) =>
      Promise.resolve(
        store.reminders
          .filter((r) => r.entityId === entityId && r.userId === userId)
          .sort((a, b) => (a.dueOn < b.dueOn ? -1 : a.dueOn > b.dueOn ? 1 : 0))
          .slice(0, limit)
          .map(viewOf),
      ),
  };

  const sameKey = (draft: EmailDeliveryDraft) => (stored: StoredEmailDelivery) =>
    stored.entityId === draft.entityId &&
    (draft.kind === 'invitation'
      ? stored.id === draft.id
      : stored.reminder?.reminderId === draft.reminderId &&
        stored.reminder.notice === draft.notice &&
        stored.reminder.dueOn === draft.dueOn);

  const emailDeliveries: EmailDeliveryRepository = {
    claim: (draft) => {
      const now = options.now();
      const existing = store.emailDeliveries.find(sameKey(draft));
      if (!existing) {
        store.emailDeliveries.push({
          id: draft.id,
          entityId: draft.entityId,
          userId: draft.userId,
          kind: draft.kind,
          status: 'pending',
          reminder:
            draft.kind === 'reminder'
              ? { reminderId: draft.reminderId, notice: draft.notice, dueOn: draft.dueOn }
              : null,
          failureCode: null,
          createdAt: now,
          updatedAt: now,
        });
        return Promise.resolve({ claimed: true, id: draft.id });
      }
      const reclaimable =
        existing.status === 'failed' ||
        (existing.status === 'pending' && isStaleClaim(existing.updatedAt, now));
      if (!reclaimable) {
        return Promise.resolve({ claimed: false, id: existing.id, status: existing.status });
      }
      Object.assign(existing, { status: 'pending', failureCode: null, updatedAt: now });
      return Promise.resolve({ claimed: true, id: existing.id });
    },
    settle: (entityId, id, outcome) => {
      const found = store.emailDeliveries.find(
        (d) => d.entityId === entityId && d.id === id && d.status === 'pending',
      );
      if (found) {
        Object.assign(found, {
          status: outcome.status,
          failureCode: outcome.status === 'failed' ? outcome.failureCode : null,
          updatedAt: options.now(),
        });
      }
      return Promise.resolve();
    },
    expireInvitations: (entityId, userId, exceptId) => {
      for (const d of store.emailDeliveries) {
        if (
          d.entityId === entityId &&
          d.userId === userId &&
          d.kind === 'invitation' &&
          d.id !== exceptId &&
          d.status !== 'expired'
        ) {
          Object.assign(d, { status: 'expired', updatedAt: options.now() });
        }
      }
      return Promise.resolve();
    },
    latestInvitations: (entityId) => {
      const latest = new Map<string, StoredEmailDelivery>();
      for (const d of store.emailDeliveries) {
        if (d.entityId !== entityId || d.kind !== 'invitation') continue;
        const current = latest.get(d.userId);
        if (!current || d.createdAt >= current.createdAt) latest.set(d.userId, d);
      }
      return Promise.resolve(
        [...latest.values()].map((d) => ({
          userId: d.userId,
          deliveryId: d.id,
          status: d.status,
          createdAt: d.createdAt,
        })),
      );
    },
  };

  const entityDirectory: EntityDirectory = {
    list: async (headCapability) =>
      Promise.all(
        store.entities.toReversed().map(async ({ id: entityId, name }) => {
          const deliveries = await emailDeliveries.latestInvitations(entityId);
          const isHead = (roleId: string | null) =>
            store.roles.some(
              (r) => r.id === roleId && r.capabilities.map(String).includes(headCapability),
            );
          const heads = membersOf(entityId)
            .filter((member) => isHead(member.roleId))
            .map(({ userId, displayName, email, status, invitationExpiresAt }) => ({
              userId,
              displayName,
              email,
              status,
              invitationExpiresAt,
              emailStatus: deliveries.find((d) => d.userId === userId)?.status ?? null,
            }));
          const createdAt = store.provisionedAt.get(entityId) ?? options.now();
          const last = lastChangeOf(entityId);
          const deactivation =
            last?.status === 'deactivated' ? { at: last.changedAt, note: last.note } : null;
          const status = currentStatusOf(entityId);
          return { entityId, name, createdAt, status, deactivation, heads };
        }),
      ),
  };

  const reminderMailQueue: ReminderMailQueue = {
    listDue: (today) =>
      Promise.resolve(
        store.reminders
          .filter((r) => {
            const user = store.users.find((u) => u.id === r.userId);
            return user?.status === 'active' && isOpen(r.entityId) && noticeFor(r, today) !== null;
          })
          .map((r) => ({ entityId: r.entityId, reminderId: r.id })),
      ),
  };

  return {
    store,
    emailDeliveries,
    reminderMailQueue,
    entities,
    entityDirectory,
    roles,
    users,
    identities,
    team,
    invitations,
    sessions,
    activityLog,
    idempotencyKeys,
    reminders,
  };
}

export async function plantEntity(platform: InMemoryPlatform, name: string): Promise<string> {
  const result = await provisionEntity(
    { entities: platform.entities, catalogs: testCatalogs, defaultRoles: testRoleTemplates },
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
