import type { Result } from '@app/kernel/result';
import type {
  ActivityLogEntry,
  ActivitySubject,
  RecordedActivity,
} from '../domain/activity-log-entry.ts';
import type { Entity } from '../domain/entity.ts';
import type { ExternalIdentity } from '../domain/external-identity.ts';
import type { DesignTag } from '../domain/form-design.ts';
import type { FormField } from '../domain/form-schema.ts';
import type { FormTemplateVersion, StoredDesign } from '../domain/form-template-version.ts';
import type { IdempotencyKey } from '../domain/idempotency-key.ts';
import type {
  EarlyNoticeDays,
  Reminder,
  ReminderSubject,
  ReminderSubjectType,
} from '../domain/reminder.ts';
import type { Role } from '../domain/role.ts';
import type { Session } from '../domain/session.ts';
import type { User } from '../domain/user.ts';
import type { Actor } from './actor.ts';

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

export interface FormTemplateVersionView {
  readonly id: string;
  readonly entityId: string;
  readonly code: string;
  readonly formVersion: string;
  readonly title: string;
  readonly effectiveFrom: string;
  readonly schema: { readonly fields: readonly FormField[] };
  readonly design: StoredDesign;
}

// Versions are immutable: there is no update. save is idempotent by version id, so a retried
// registration completes without a duplicate.
export interface FormTemplateRepository {
  save(
    version: FormTemplateVersion,
  ): Promise<Result<void, 'duplicate_version' | 'duplicate_effective_date'>>;
  findEffective(
    entityId: string,
    code: string,
    on: string,
  ): Promise<FormTemplateVersionView | null>;
}

// Conditional write: the same bytes under the same key are a no-op, other bytes throw. Throws on
// timeout, so the registration fails closed before any row exists.
export interface FormDesignStore {
  put(objectKey: string, bytes: Uint8Array): Promise<void>;
}

export interface TemplateSyntaxIssue {
  readonly id: string;
  readonly tag?: string;
}

export type DesignInspection =
  | { ok: true; value: { tags: readonly DesignTag[]; sha256: string; sizeBytes: number } }
  | { ok: false; error: 'not_a_docx' | 'macro_enabled' | 'too_large' }
  | { ok: false; error: 'invalid_template_syntax'; issues: readonly TemplateSyntaxIssue[] };

// Guards a hostile file before unzipping it, then lists its tags. Hashing lives here too, next to
// the bytes it reads.
export interface FormDesignInspector {
  inspect(bytes: Uint8Array): Promise<DesignInspection>;
}

export interface ReminderView {
  readonly id: string;
  readonly subjectType: ReminderSubjectType;
  readonly subjectId: string;
  readonly subjectLabel: string;
  readonly dueOn: string;
  readonly earlyNoticeDays: EarlyNoticeDays;
}

// Personal: every method takes the user as well as the entity. save inserts or updates by
// (entity, user, subject) and keeps the id of the first time; remove is idempotent.
export interface ReminderRepository {
  save(reminder: Reminder): Promise<void>;
  find(entityId: string, userId: string, subject: ReminderSubject): Promise<ReminderView | null>;
  remove(entityId: string, userId: string, subject: ReminderSubject): Promise<void>;
  listForUser(entityId: string, userId: string, limit: number): Promise<ReminderView[]>;
}

// Consumer port towards the module that owns the subject, as if it crossed the network. null when
// the subject does not exist or the actor may not see it: both look the same.
export interface ReminderSubjects {
  resolve(actor: Actor, subject: ReminderSubject): Promise<{ label: string } | null>;
}
