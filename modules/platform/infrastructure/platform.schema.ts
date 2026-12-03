import { entityScopedTable } from '@app/database/schema';
import {
  foreignKey,
  index,
  pgEnum,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

// Foreign keys skip RLS, so every reference carries entity_id: a row of entity A can never point
// at a user or role of entity B, even if it knows the id.
// Why: docs/diseno/003-F0-03-plataforma-roles-capacidades.md.

export const userStatus = pgEnum('user_status', ['active', 'disabled']);

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const entities = entityScopedTable(
  'entities',
  { name: text('name').notNull(), createdAt: createdAt() },
  (t) => [primaryKey({ name: 'entities_pkey', columns: [t.entityId] })],
);

export const users = entityScopedTable(
  'users',
  {
    id: uuid('id').primaryKey(),
    displayName: text('display_name').notNull(),
    email: text('email'),
    status: userStatus('status').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('users_id_entity_unique').on(t.id, t.entityId),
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
