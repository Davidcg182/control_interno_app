import { entityScopedTable } from '@app/database/schema';
import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { activityOrigins } from '../domain/activity-log-entry.ts';
import { emailKinds, emailStatuses } from '../domain/email-delivery.ts';
import { entityStatuses } from '../domain/entity-status.ts';
import type { FormField } from '../domain/form-schema.ts';
import { type EarlyNoticeDays, reminderNotices, reminderSubjectTypes } from '../domain/reminder.ts';

// Foreign keys skip RLS, so every reference carries entity_id: a row of entity A can never point
// at a user or role of entity B, even if it knows the id.
// Why: docs/diseno/003-F0-03-plataforma-roles-capacidades.md.

// 'invited' goes last: Postgres appends the value to the existing type.
export const userStatus = pgEnum('user_status', ['active', 'disabled', 'invited']);

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const entityStatus = pgEnum('entity_status', entityStatuses);

export const entities = entityScopedTable(
  'entities',
  {
    name: text('name').notNull(),
    status: entityStatus('status').notNull().default('active'),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ name: 'entities_pkey', columns: [t.entityId] })],
);

export const entityStatusChanges = entityScopedTable(
  'entity_status_changes',
  {
    id: uuid('id').primaryKey(),
    status: entityStatus('status').notNull(),
    note: text('note'),
    // No foreign key: the operator is a user of another entity.
    changedByUserId: uuid('changed_by_user_id').notNull(),
    // Not now(): that is when the transaction began, before it waited for the entity's row.
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (t) => [
    index('entity_status_changes_entity_idx').on(t.entityId, t.createdAt),
    foreignKey({
      name: 'entity_status_changes_entity_fk',
      columns: [t.entityId],
      foreignColumns: [entities.entityId],
    }),
  ],
);

export const users = entityScopedTable(
  'users',
  {
    id: uuid('id').primaryKey(),
    displayName: text('display_name').notNull(),
    email: text('email'),
    status: userStatus('status').notNull(),
    invitationExpiresAt: timestamp('invitation_expires_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique('users_id_entity_unique').on(t.id, t.entityId),
    // Across every entity: indexes are not subject to RLS.
    uniqueIndex('users_email_unique').on(sql`lower(${t.email})`),
    foreignKey({
      name: 'users_entity_fk',
      columns: [t.entityId],
      foreignColumns: [entities.entityId],
    }),
  ],
);

export const externalIdentities = entityScopedTable(
  'external_identities',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull(),
    issuer: text('issuer').notNull(),
    subject: text('subject').notNull(),
    linkedAt: timestamp('linked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('external_identities_issuer_subject_unique').on(t.issuer, t.subject),
    foreignKey({
      name: 'external_identities_user_fk',
      columns: [t.userId, t.entityId],
      foreignColumns: [users.id, users.entityId],
    }),
  ],
);

export const roles = entityScopedTable(
  'roles',
  { id: uuid('id').primaryKey(), name: text('name').notNull(), createdAt: createdAt() },
  (t) => [
    unique('roles_entity_name_unique').on(t.entityId, t.name),
    unique('roles_id_entity_unique').on(t.id, t.entityId),
    foreignKey({
      name: 'roles_entity_fk',
      columns: [t.entityId],
      foreignColumns: [entities.entityId],
    }),
  ],
);

export const roleCapabilities = entityScopedTable(
  'role_capabilities',
  { roleId: uuid('role_id').notNull(), capability: text('capability').notNull() },
  (t) => [
    primaryKey({ name: 'role_capabilities_pkey', columns: [t.roleId, t.capability] }),
    foreignKey({
      name: 'role_capabilities_role_fk',
      columns: [t.roleId, t.entityId],
      foreignColumns: [roles.id, roles.entityId],
    }),
  ],
);

export const userRoles = entityScopedTable(
  'user_roles',
  { userId: uuid('user_id').notNull(), roleId: uuid('role_id').notNull() },
  (t) => [
    primaryKey({ name: 'user_roles_pkey', columns: [t.userId, t.roleId] }),
    unique('user_roles_one_per_user').on(t.entityId, t.userId),
    foreignKey({
      name: 'user_roles_user_fk',
      columns: [t.userId, t.entityId],
      foreignColumns: [users.id, users.entityId],
    }),
    foreignKey({
      name: 'user_roles_role_fk',
      columns: [t.roleId, t.entityId],
      foreignColumns: [roles.id, roles.entityId],
    }),
  ],
);

const instant = (name: string) => timestamp(name, { withTimezone: true }).notNull();

// Only the SHA-256 of the token is stored: a leaked copy of the table opens no session.
export const sessions = entityScopedTable(
  'sessions',
  {
    id: uuid('id').primaryKey(),
    tokenHash: text('token_hash').notNull(),
    userId: uuid('user_id').notNull(),
    issuer: text('issuer').notNull(),
    subject: text('subject').notNull(),
    createdAt: instant('created_at'),
    lastSeenAt: instant('last_seen_at'),
    expiresAt: instant('expires_at'),
  },
  (t) => [
    unique('sessions_token_hash_unique').on(t.tokenHash),
    foreignKey({
      name: 'sessions_user_fk',
      columns: [t.userId, t.entityId],
      foreignColumns: [users.id, users.entityId],
    }),
    index('sessions_last_seen_at_idx').on(t.lastSeenAt),
  ],
);

export const activityOrigin = pgEnum('activity_origin', activityOrigins);

// Append-only: the migration activity-log-append-only revokes UPDATE and DELETE from the app and
// adds triggers that reject UPDATE, DELETE and TRUNCATE for everyone and stamp occurred_at.
export const activityLogEntries = entityScopedTable(
  'activity_log_entries',
  {
    id: uuid('id').primaryKey(),
    recordedBy: uuid('recorded_by').notNull(),
    origin: activityOrigin('origin').notNull(),
    action: text('action').notNull(),
    subjectType: text('subject_type'),
    subjectId: uuid('subject_id'),
    correlationId: text('correlation_id'),
    details: jsonb('details').$type<Readonly<Record<string, string>>>(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'activity_log_entries_recorded_by_fk',
      columns: [t.recordedBy, t.entityId],
      foreignColumns: [users.id, users.entityId],
    }),
    index('activity_log_entries_subject_idx').on(
      t.entityId,
      t.subjectType,
      t.subjectId,
      t.occurredAt,
    ),
    check(
      'activity_log_entries_subject_pair',
      sql`(${t.subjectType} is null) = (${t.subjectId} is null)`,
    ),
  ],
);

// Purged after 24 h by purge_idempotency_keys (pnpm idempotency:purge), so the table stays small.
export const idempotencyKeys = entityScopedTable(
  'idempotency_keys',
  {
    userId: uuid('user_id').notNull(),
    key: uuid('key').notNull(),
    operation: text('operation').notNull(),
    requestHash: text('request_hash').notNull(),
    resourceId: uuid('resource_id').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'idempotency_keys_pkey', columns: [t.entityId, t.userId, t.key] }),
    foreignKey({
      name: 'idempotency_keys_user_fk',
      columns: [t.userId, t.entityId],
      foreignColumns: [users.id, users.entityId],
    }),
    index('idempotency_keys_created_at_idx').on(t.createdAt),
  ],
);

// Append-only, like the activity log (migration form-template-versions-append-only): a correction is
// a new version or an annulment. Version and date are unique only among the live ones, which the
// repository checks under a lock: a constraint would count the annulled ones too.
export const formTemplateVersions = entityScopedTable(
  'form_template_versions',
  {
    id: uuid('id').primaryKey(),
    code: text('code').notNull(),
    formVersion: text('form_version').notNull(),
    title: text('title').notNull(),
    effectiveFrom: date('effective_from', { mode: 'string' }).notNull(),
    schema: jsonb('schema').$type<{ fields: readonly FormField[] }>().notNull(),
    designObjectKey: text('design_object_key').notNull(),
    designSha256: text('design_sha256').notNull(),
    designSizeBytes: integer('design_size_bytes').notNull(),
    // Missing in the versions registered by command, before F0-21.
    sourceFile: text('source_file'),
    registeredBy: text('registered_by'),
    registeredByUserId: uuid('registered_by_user_id'),
    registeredAt: timestamp('registered_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('form_template_versions_code_effective_idx').on(t.entityId, t.code, t.effectiveFrom),
    unique('form_template_versions_id_entity_unique').on(t.id, t.entityId),
    foreignKey({
      name: 'form_template_versions_entity_fk',
      columns: [t.entityId],
      foreignColumns: [entities.entityId],
    }),
  ],
);

// Append-only too: an annulled version is uploaded again as another one.
export const formTemplateAnnulments = entityScopedTable(
  'form_template_annulments',
  {
    id: uuid('id').primaryKey(),
    versionId: uuid('version_id').notNull(),
    annulledBy: text('annulled_by').notNull(),
    annulledByUserId: uuid('annulled_by_user_id').notNull(),
    note: text('note').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('form_template_annulments_version_unique').on(t.versionId),
    foreignKey({
      name: 'form_template_annulments_version_fk',
      columns: [t.versionId, t.entityId],
      foreignColumns: [formTemplateVersions.id, formTemplateVersions.entityId],
    }),
  ],
);

export const reminderSubjectType = pgEnum('reminder_subject_type', reminderSubjectTypes);

// One per user and subject. No foreign key towards the subject: it lives in another module, which
// platform never reads. Completing a reminder deletes it, so the table stays small.
export const reminders = entityScopedTable(
  'reminders',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull(),
    subjectType: reminderSubjectType('subject_type').notNull(),
    subjectId: uuid('subject_id').notNull(),
    subjectLabel: text('subject_label').notNull(),
    dueOn: date('due_on', { mode: 'string' }).notNull(),
    earlyNoticeDays: smallint('early_notice_days').$type<EarlyNoticeDays>().notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('reminders_user_subject_unique').on(t.entityId, t.userId, t.subjectType, t.subjectId),
    unique('reminders_id_entity_unique').on(t.id, t.entityId),
    index('reminders_user_due_on_idx').on(t.entityId, t.userId, t.dueOn),
    foreignKey({
      name: 'reminders_user_fk',
      columns: [t.userId, t.entityId],
      foreignColumns: [users.id, users.entityId],
    }),
    check('reminders_subject_label_length', sql`char_length(${t.subjectLabel}) between 1 and 200`),
    check('reminders_early_notice_days', sql`${t.earlyNoticeDays} in (1, 2)`),
  ],
);

export const emailKind = pgEnum('email_kind', emailKinds);
export const emailStatus = pgEnum('email_status', emailStatuses);
export const reminderNotice = pgEnum('reminder_notice', reminderNotices);

// Operational state, not a log: no address and no text. Rows go with their invitation or reminder
// (cascade), and there is at most one per invitation sent or per notice, so no purge job.
export const emailDeliveries = entityScopedTable(
  'email_deliveries',
  {
    id: uuid('id').primaryKey(),
    kind: emailKind('kind').notNull(),
    status: emailStatus('status').notNull(),
    userId: uuid('user_id').notNull(),
    reminderId: uuid('reminder_id'),
    notice: reminderNotice('notice'),
    dueOn: date('due_on', { mode: 'string' }),
    failureCode: text('failure_code'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // NULLs never collide, so invitations are not bound by it.
    unique('email_deliveries_notice_unique').on(t.entityId, t.reminderId, t.notice, t.dueOn),
    index('email_deliveries_user_idx').on(t.entityId, t.userId, t.createdAt),
    foreignKey({
      name: 'email_deliveries_user_fk',
      columns: [t.userId, t.entityId],
      foreignColumns: [users.id, users.entityId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'email_deliveries_reminder_fk',
      columns: [t.reminderId, t.entityId],
      foreignColumns: [reminders.id, reminders.entityId],
    }).onDelete('cascade'),
    check(
      'email_deliveries_reminder_fields',
      sql`(${t.kind} = 'reminder') = (${t.reminderId} is not null and ${t.notice} is not null and ${t.dueOn} is not null)
        and (${t.kind} = 'reminder' or (${t.reminderId} is null and ${t.notice} is null and ${t.dueOn} is null))`,
    ),
  ],
);
