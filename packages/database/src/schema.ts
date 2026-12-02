import { sql } from 'drizzle-orm';
import {
  type AnyPgColumnBuilder,
  type PgBuildExtraConfigColumns,
  pgPolicy,
  pgTable,
  type PgTableExtraConfigValue,
  uuid,
} from 'drizzle-orm/pg-core';

// Fails closed: without app.entity_id the setting is NULL or '', the comparison is NULL,
// so no row is visible and no row can be written.
const sameEntityAsTransaction = sql`entity_id = nullif(current_setting('app.entity_id', true), '')::uuid`;

const entityIdColumn = () => uuid('entity_id').notNull();

type WithEntityId<TColumns> = TColumns & { entityId: ReturnType<typeof entityIdColumn> };

export function entityScopedTable<
  TName extends string,
  TColumns extends Record<string, AnyPgColumnBuilder>,
>(
  name: TName,
  columns: TColumns,
  extraConfig: (
    table: PgBuildExtraConfigColumns<WithEntityId<TColumns>>,
  ) => PgTableExtraConfigValue[] = () => [],
) {
  const withEntityId: WithEntityId<TColumns> = { ...columns, entityId: entityIdColumn() };
  return pgTable.withRLS(name, withEntityId, (table) => [
    ...extraConfig(table),
    pgPolicy('entity_isolation', {
      as: 'permissive',
      for: 'all',
      to: 'public',
      using: sameEntityAsTransaction,
      withCheck: sameEntityAsTransaction,
    }),
  ]);
}
