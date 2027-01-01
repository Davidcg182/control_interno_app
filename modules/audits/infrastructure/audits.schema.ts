import { entityScopedTable } from '@app/database/schema';
import { sql } from 'drizzle-orm';
import {
  check,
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
import { auditTypes } from '../domain/audit.ts';
import { auditParticipantRoles } from '../domain/audit-participant.ts';
import type { AuditPlanContent } from '../domain/audit-plan.ts';

// No foreign key leaves the module: user ids belong to platform, which audits never reads.
// Why: docs/diseno/007-F0-07-auditoria-vacia.md.

export const auditType = pgEnum('audit_type', auditTypes);
export const auditParticipantRole = pgEnum('audit_participant_role', auditParticipantRoles);

export const audits = entityScopedTable(
  'audits',
  {
    id: uuid('id').primaryKey(),
    title: text('title').notNull(),
    type: auditType('type').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    completedSteps: smallint('completed_steps').notNull().default(0),
  },
  (t) => [
    unique('audits_id_entity_unique').on(t.id, t.entityId),
    check('audits_title_length', sql`char_length(${t.title}) between 3 and 200`),
    check('audits_completed_steps_range', sql`${t.completedSteps} between 0 and 6`),
  ],
);

export const auditParticipants = entityScopedTable(
  'audit_participants',
  {
    auditId: uuid('audit_id').notNull(),
    userId: uuid('user_id').notNull(),
    role: auditParticipantRole('role').notNull(),
  },
  (t) => [
    primaryKey({ name: 'audit_participants_pkey', columns: [t.entityId, t.auditId, t.userId] }),
    foreignKey({
      name: 'audit_participants_audit_fk',
      columns: [t.auditId, t.entityId],
      foreignColumns: [audits.id, audits.entityId],
    }),
    index('audit_participants_user_idx').on(t.entityId, t.userId),
    uniqueIndex('audit_participants_one_lead_idx')
      .on(t.entityId, t.auditId)
      .where(sql`${t.role} = 'lead_auditor'`),
  ],
);

// Codes of national norms, without a foreign key: the corpus belongs to regulations.
export const auditRegulations = entityScopedTable(
  'audit_regulations',
  {
    auditId: uuid('audit_id').notNull(),
    code: text('code').notNull(),
    // Null in the rows from before authors were kept.
    addedBy: uuid('added_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'audit_regulations_pkey', columns: [t.entityId, t.auditId, t.code] }),
    foreignKey({
      name: 'audit_regulations_audit_fk',
      columns: [t.auditId, t.entityId],
      foreignColumns: [audits.id, audits.entityId],
    }),
  ],
);

// The plan people write, one row by version. The content is read and written whole.
export const auditPlans = entityScopedTable(
  'audit_plans',
  {
    id: uuid('id').primaryKey(),
    auditId: uuid('audit_id').notNull(),
    version: smallint('version').notNull(),
    revision: integer('revision').notNull(),
    // Partial: a plan kept before a field existed does not have it.
    content: jsonb('content').$type<Partial<AuditPlanContent>>().notNull(),
    updatedBy: uuid('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    lastChangeId: uuid('last_change_id').notNull(),
  },
  (t) => [
    unique('audit_plans_id_entity_unique').on(t.id, t.entityId),
    unique('audit_plans_version_unique').on(t.entityId, t.auditId, t.version),
    foreignKey({
      name: 'audit_plans_audit_fk',
      columns: [t.auditId, t.entityId],
      foreignColumns: [audits.id, audits.entityId],
    }),
  ],
);

// The version of each official form the documents of an audit use. Without a foreign key: the
// versions belong to platform.
export const auditFormVersions = entityScopedTable(
  'audit_form_versions',
  {
    auditId: uuid('audit_id').notNull(),
    formCode: text('form_code').notNull(),
    versionId: uuid('version_id').notNull(),
    pinnedAt: timestamp('pinned_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'audit_form_versions_pkey', columns: [t.entityId, t.auditId, t.formCode] }),
    foreignKey({
      name: 'audit_form_versions_audit_fk',
      columns: [t.auditId, t.entityId],
      foreignColumns: [audits.id, audits.entityId],
    }),
  ],
);
