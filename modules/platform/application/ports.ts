import type { Result } from '@app/kernel/result';
import type {
  ActivityLogEntry,
  ActivitySubject,
  RecordedActivity,
} from '../domain/activity-log-entry.ts';
import type { Entity } from '../domain/entity.ts';
import type { ExternalIdentity } from '../domain/external-identity.ts';
import type { IdempotencyKey } from '../domain/idempotency-key.ts';
import type { Role } from '../domain/role.ts';
import type { Session } from '../domain/session.ts';
import type { User } from '../domain/user.ts';

// Every method that reads or writes entity data takes the entity: adapters filter by it and
// run under its RLS context (double barrier). Only IdentityDirectory works without one.
export interface EntityRepository {
  provision(entity: Entity, defaultRoles: readonly Role[]): Promise<void>;
  exists(entityId: string): Promise<boolean>;
}

export interface RoleRepository {
  save(role: Role): Promise<Result<void, 'duplicate_role_name'>>;
  findExistingIds(entityId: string, roleIds: readonly string[]): Promise<string[]>;
  findIdByName(entityId: string, name: string): Promise<string | null>;
  capabilitiesOfUser(entityId: string, userId: string): Promise<string[]>;
}

export interface UserRepository {
  register(
    user: User,
    identity: ExternalIdentity,
    roleIds: readonly string[],
  ): Promise<Result<void, 'identity_already_linked'>>;
  linkIdentity(
    entityId: string,
    userId: string,
    identity: ExternalIdentity,
  ): Promise<Result<void, 'identity_already_linked'>>;
  findById(entityId: string, userId: string): Promise<User | null>;
  updateStatus(user: User): Promise<void>;
}

// Answers only for an active user's exact (issuer, subject) pair: it cannot list anything.
export interface IdentityDirectory {
  resolve(issuer: string, subject: string): Promise<{ userId: string; entityId: string } | null>;
}

// Issues the token and keeps only its hash. findByToken and purgeExpired run without entity context
// (bounded SECURITY DEFINER functions); touch and remove take the entity like every other port.
export interface SessionStore {
  open(session: Session): Promise<string>;
  findByToken(token: string): Promise<Session | null>;
  touch(entityId: string, sessionId: string, at: Date): Promise<void>;
  remove(entityId: string, sessionId: string): Promise<void>;
  purgeExpired(idleTimeoutMs: number): Promise<number>;
}

// Append-only: there is no update or delete. record is idempotent by entry id, so a retry with the
// same id completes what a failed request left out.
export interface ActivityLog {
  record(entry: ActivityLogEntry): Promise<void>;
  listBySubject(entityId: string, subject: ActivitySubject): Promise<RecordedActivity[]>;
}

// claim inserts the key unless the same (entity, user, key) exists, and returns the stored one: the
// caller compares it. purgeOlderThan crosses entities (scheduled job).
export interface IdempotencyKeyStore {
  claim(key: IdempotencyKey): Promise<IdempotencyKey>;
  purgeOlderThan(maxAgeMs: number): Promise<number>;
}
