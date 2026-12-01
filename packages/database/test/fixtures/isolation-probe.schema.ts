import { text, uuid } from 'drizzle-orm/pg-core';
import { entityScopedTable } from '../../src/schema.ts';

export const isolationProbes = entityScopedTable('isolation_probes', {
  id: uuid('id').primaryKey().defaultRandom(),
  label: text('label').notNull(),
});
