import { sql } from 'drizzle-orm';
import { type AnyPgColumnBuilder, pgPolicy, pgTable, uuid } from 'drizzle-orm/pg-core';

// Fails closed: without app.entity_id the setting is NULL or '', the comparison is NULL,
// so no row is visible and no row can be written.
const sameEntityAsTransaction = sql`entity_id = nullif(current_setting('app.entity_id', true), '')::uuid`;

export function entityScopedTable<
  TName extends string,
  TColumns extends Record<string, AnyPgColumnBuilder>,
>(name: TName, columns: TColumns) {
  return pgTable.withRLS(name, { ...columns, entityId: uuid('entity_id').notNull() }, () => [
    pgPolicy('entity_isolation', {
      as: 'permissive',
      for: 'all',
      to: 'public',
      using: sameEntityAsTransaction,
      withCheck: sameEntityAsTransaction,
    }),
  ]);
}
