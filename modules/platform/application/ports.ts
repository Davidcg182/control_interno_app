import type { Result } from '@app/kernel/result';
import type {
  ActivityLogEntry,
  ActivitySubject,
  RecordedActivity,
} from '../domain/activity-log-entry.ts';
import type {
  AccountFailure,
  DeliveryFailure,
  EmailStatus,
  MailFailure,
} from '../domain/email-delivery.ts';
import type { Entity } from '../domain/entity.ts';
import type { EntityStatus, EntityStatusChange } from '../domain/entity-status.ts';
import type { ExternalIdentity } from '../domain/external-identity.ts';
import type { DesignTag } from '../domain/form-design.ts';
import type { FormDefinition } from '../domain/form-definition.ts';
import type { FormField } from '../domain/form-schema.ts';
import type {
  FormTemplateAnnulment,
  FormTemplateVersion,
  StoredDesign,
} from '../domain/form-template-version.ts';
import type { IdempotencyKey } from '../domain/idempotency-key.ts';
import type {
  EarlyNoticeDays,
  Reminder,
  ReminderNotice,
  ReminderSubject,
  ReminderSubjectType,
} from '../domain/reminder.ts';
import type { Role } from '../domain/role.ts';
import type { Session } from '../domain/session.ts';
import type { User, UserStatus } from '../domain/user.ts';
import type { Actor } from './actor.ts';

export interface EntityHead {
  readonly userId: string;
  readonly displayName: string;
  readonly email: string | null;
  readonly status: UserStatus;
  readonly invitationExpiresAt: Date | null;
  // Of the latest invitation email; null when none was ever sent.
  readonly emailStatus: EmailStatus | null;
}

export interface EntityOverview {
  readonly entityId: string;
  readonly name: string;
  readonly createdAt: Date;
  readonly status: EntityStatus;
  // Null while the entity is active.
  readonly deactivation: { readonly at: Date; readonly note: string | null } | null;
  readonly heads: readonly EntityHead[];
}

// The operator's view across entities: the 200 most recent, and of their people only the heads.
export interface EntityDirectory {
  list(headCapability: string): Promise<EntityOverview[]>;
}

// Every method that reads or writes entity data takes the entity: adapters filter by it and
// run under its RLS context (double barrier). Only IdentityDirectory works without one.
export interface EntityRepository {
  // Entity, roles and the first invitee in one transaction, or nothing at all.
  provision(
    entity: Entity,
    defaultRoles: readonly Role[],
    firstInvitee?: { user: User; roleId: string },
  ): Promise<Result<void, 'already_provisioned' | 'email_already_registered'>>;
  exists(entityId: string): Promise<boolean>;
  nameOf(entityId: string): Promise<string | null>;
  // Null when it does not exist.
  statusOf(entityId: string): Promise<EntityStatus | null>;
  // Writes only when the status is another one, so two at once leave one change. Answers the last
  // stored change, or null when the entity never changed. The store sets changedAt.
  setStatus(change: Omit<EntityStatusChange, 'changedAt'>): Promise<EntityStatusChange | null>;
}

// Consumer port towards the module that owns the requests of an entity, as if it crossed the
// network. Idempotent: repeating it only cancels what is still pending.
export interface PendingEntityRequests {
  cancelAll(input: { actor: Actor; entityId: string; closureId: string }): Promise<void>;
}

export interface RoleRepository {
  save(role: Role): Promise<Result<void, 'duplicate_role_name'>>;
  findExistingIds(entityId: string, roleIds: readonly string[]): Promise<string[]>;
  findIdByName(entityId: string, name: string): Promise<string | null>;
  list(entityId: string): Promise<TeamRole[]>;
  capabilitiesOfUser(entityId: string, userId: string): Promise<string[]>;
}

export interface TeamRole {
  readonly id: string;
  readonly name: string;
  readonly capabilities: readonly string[];
}

export interface TeamMember {
  readonly userId: string;
  readonly displayName: string;
  readonly email: string | null;
  readonly status: UserStatus;
  readonly invitationExpiresAt: Date | null;
  readonly roleId: string | null;
}

export type TeamChange =
  | { kind: 'invite'; invitee: User; roleId: string }
  | { kind: 'set_role'; userId: string; roleId: string }
  | { kind: 'set_status'; userId: string; status: 'active' | 'disabled' }
  | { kind: 'revoke'; userId: string }
  | { kind: 'renew'; userId: string; expiresAt: Date }
  | { kind: 'none' };

export interface TeamRepository {
  list(entityId: string): Promise<TeamMember[]>;
  // decide sees the members under a per-entity lock and its change is applied in the same
  // transaction, so two concurrent requests cannot both pass a limit. It must be pure.
  change<E extends string>(
    entityId: string,
    decide: (members: readonly TeamMember[]) => Result<TeamChange, E>,
  ): Promise<Result<TeamChange, E | 'email_already_registered'>>;
  // invited → active.
  activate(entityId: string, userId: string): Promise<Result<void, 'not_pending'>>;
}

// Runs without entity context: each method matches one exact identity or already normalized email.
export interface InvitationDirectory {
  // Never one of a deactivated entity.
  findPending(identity: {
    issuer: string;
    subject: string;
  }): Promise<{ userId: string; entityId: string } | null>;
  releaseExpired(email: string): Promise<void>;
  // When the account or live invitation holding the email was created.
  registeredSince(email: string): Promise<Date | null>;
}

export interface UserRepository {
  register(
    user: User,
    identity: ExternalIdentity,
    roleId: string | null,
  ): Promise<Result<void, 'identity_already_linked' | 'email_already_registered'>>;
  linkIdentity(
    entityId: string,
    userId: string,
    identity: ExternalIdentity,
  ): Promise<Result<void, 'identity_already_linked'>>;
  identityOf(entityId: string, userId: string, issuer: string): Promise<ExternalIdentity | null>;
  // Drops the one the user had with that issuer, in the same transaction.
  replaceIdentity(
    entityId: string,
    userId: string,
    identity: ExternalIdentity,
  ): Promise<Result<void, 'identity_already_linked'>>;
  findById(entityId: string, userId: string): Promise<User | null>;
  updateStatus(user: User): Promise<void>;
}

// Answers only for the exact (issuer, subject) pair of an active user in an active entity: it cannot
// list anything.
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
  removeAllOf(entityId: string): Promise<void>;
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
  // Missing in what was registered by command, before the head of control had a screen.
  readonly sourceFile?: string;
  readonly registeredBy?: string;
  readonly registeredByUserId?: string;
  readonly annulment?: FormTemplateAnnulment;
}

// Versions are immutable: there is no update. The saves check their rules again under a lock, since
// two heads of control may decide at once; save is idempotent by version id.
export interface FormTemplateRepository {
  // Annulled ones too, by code and effective date.
  list(entityId: string, code?: string): Promise<FormTemplateVersionView[]>;
  find(entityId: string, versionId: string): Promise<FormTemplateVersionView | null>;
  save(
    version: FormTemplateVersion,
  ): Promise<Result<void, 'duplicate_version' | 'duplicate_effective_date'>>;
  // False unless it is the last live version of its code.
  saveAnnulment(annulment: FormTemplateAnnulment): Promise<boolean>;
  // Of the live ones.
  findEffective(
    entityId: string,
    code: string,
    on: string,
  ): Promise<FormTemplateVersionView | null>;
}

// Conditional write: the same bytes under the same key are a no-op, other bytes throw. Throws on
// timeout, so the registration fails closed before any row exists. get throws also when the object
// is missing or its hash is not the registered one: a document never comes out of another design.
export interface FormDesignStore {
  put(objectKey: string, bytes: Uint8Array): Promise<void>;
  get(design: StoredDesign): Promise<Uint8Array>;
}

// The forms the app fills, as the modules that own them declare them; the composition root joins
// them. baseDesign gives the generic .docx used while the entity has no version of its own.
export interface FormDefinitions {
  list(): readonly FormDefinition[];
  baseDesign(code: string): Promise<Uint8Array>;
}

// Never markup: whatever a person wrote ends up as text in the document.
export interface FormValues {
  readonly [field: string]: string | boolean | readonly FormValues[];
}

// What the pen drew in each box, as points of a canvas of 600 x 200 and never as a picture.
export type FormSignatures = Readonly<
  Record<string, readonly (readonly (readonly [x: number, y: number])[])[]>
>;

export interface DocumentRenderer {
  // busy: another file is being read or filled and its turn did not come in time.
  fill(
    design: Uint8Array,
    values: FormValues,
    signatures: FormSignatures,
  ): Promise<Result<Uint8Array, 'busy' | 'failed'>>;
}

export interface PdfConverter {
  convert(docx: Uint8Array): Promise<Result<Uint8Array, 'unavailable'>>;
}

export interface TemplateSyntaxIssue {
  readonly id: string;
  readonly tag?: string;
}

export type DesignInspection =
  | { ok: true; value: { tags: readonly DesignTag[]; sha256: string; sizeBytes: number } }
  // busy: another file is being read and its turn did not come in time.
  | {
      ok: false;
      error: 'not_a_docx' | 'macro_enabled' | 'external_content' | 'too_large' | 'busy';
    }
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
  findById(
    entityId: string,
    reminderId: string,
  ): Promise<(ReminderView & { readonly userId: string }) | null>;
}

// Consumer port towards the module that owns the subject, as if it crossed the network. null when
// the subject does not exist or the actor may not see it: both look the same.
export interface ReminderSubjects {
  resolve(actor: Actor, subject: ReminderSubject): Promise<{ label: string } | null>;
}

export interface OutgoingEmail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

// Rejects nothing: every failure, timeout included, comes back as an error code.
export interface Mailer {
  send(email: OutgoingEmail): Promise<Result<void, MailFailure>>;
}

export interface IdentityAccount {
  readonly subject: string;
  readonly emailVerified: boolean;
  readonly enabled: boolean;
}

// The accounts people sign in with, at the identity provider. Every failure comes back as a code;
// implementations never log an email.
export interface IdentityAccounts {
  // Exactly the `iss` claim of the ID token.
  readonly issuer: string;
  find(
    by: { subject: string } | { email: string },
  ): Promise<Result<IdentityAccount | null, AccountFailure>>;
  create(email: string): Promise<Result<{ subject: string }, AccountFailure>>;
  // The provider emails the link to set a password, unless the person already has one.
  sendActivation(
    subject: string,
  ): Promise<Result<'sent' | 'already_activated', 'identity_unavailable'>>;
  // Both idempotent.
  setEnabled(subject: string, enabled: boolean): Promise<Result<void, 'identity_unavailable'>>;
  remove(subject: string): Promise<Result<void, 'identity_unavailable'>>;
}

export type EmailDeliveryDraft =
  | { kind: 'invitation'; id: string; entityId: string; userId: string }
  | {
      kind: 'reminder';
      id: string;
      entityId: string;
      userId: string;
      reminderId: string;
      notice: ReminderNotice;
      dueOn: string;
    };

// claimed: the caller sends and then settles. A reminder notice is keyed by (reminder, notice, due
// date), so its id may be the one of an earlier attempt.
export type EmailClaim =
  { claimed: true; id: string } | { claimed: false; id: string; status: EmailStatus };

export interface InvitationDelivery {
  readonly userId: string;
  readonly deliveryId: string;
  readonly status: EmailStatus;
  readonly createdAt: Date;
}

// claim inserts the delivery as pending, or takes back a failed or stale pending one; otherwise it
// answers what exists, so two senders never send the same email.
export interface EmailDeliveryRepository {
  claim(draft: EmailDeliveryDraft): Promise<EmailClaim>;
  settle(
    entityId: string,
    id: string,
    outcome: { status: 'sent' } | { status: 'failed'; failureCode: DeliveryFailure },
  ): Promise<void>;
  expireInvitations(entityId: string, userId: string, exceptId: string): Promise<void>;
  latestInvitations(entityId: string): Promise<InvitationDelivery[]>;
}

// Crosses the active entities (scheduled command): answers only ids, the reading happens in each one.
export interface ReminderMailQueue {
  listDue(today: string): Promise<{ entityId: string; reminderId: string }[]>;
}
