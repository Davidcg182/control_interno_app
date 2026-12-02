import { getTableConfig, index, PgDialect, text, unique, uuid } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { entityScopedTable } from './schema.ts';

const table = entityScopedTable('widgets', {
  id: uuid('id').primaryKey(),
  label: text('label').notNull(),
});
const config = getTableConfig(table);
const dialect = new PgDialect();

describe('entityScopedTable', () => {
  it('keeps the declared columns and adds a non-null uuid entity_id', () => {
    const columns = Object.fromEntries(config.columns.map((c) => [c.name, c]));

    expect(Object.keys(columns).sort()).toEqual(['entity_id', 'id', 'label']);
    expect(columns.entity_id?.getSQLType()).toBe('uuid');
    expect(columns.entity_id?.notNull).toBe(true);
  });

  it('enables row level security', () => {
    expect(config.enableRLS).toBe(true);
  });

  it('declares one entity_isolation policy that filters reads and checks writes alike', () => {
    expect(config.policies).toHaveLength(1);
    const [policy] = config.policies;

    expect(policy?.name).toBe('entity_isolation');
    expect(policy?.for).toBe('all');
    expect(policy?.to).toBe('public');
    expect(policy?.as ?? 'permissive').toBe('permissive');
    if (!policy?.using || !policy.withCheck) throw new Error('policy needs using and withCheck');

    const using = dialect.sqlToQuery(policy.using).sql;
    expect(using).toBe(`entity_id = nullif(current_setting('app.entity_id', true), '')::uuid`);
    expect(dialect.sqlToQuery(policy.withCheck).sql).toBe(using);
  });
});

describe('entityScopedTable with extra configuration', () => {
  const withExtras = getTableConfig(
    entityScopedTable(
      'gadgets',
      { id: uuid('id').primaryKey(), code: text('code').notNull() },
      (t) => [
        unique('gadgets_entity_code_unique').on(t.entityId, t.code),
        index('gadgets_code_idx').on(t.code),
      ],
    ),
  );

  it('adds the constraints and indexes, which may use entity_id', () => {
    expect(withExtras.uniqueConstraints.map((u) => [u.name, u.columns.map((c) => c.name)])).toEqual(
      [['gadgets_entity_code_unique', ['entity_id', 'code']]],
    );
    expect(withExtras.indexes.map((i) => i.config.name)).toEqual(['gadgets_code_idx']);
  });

  it('keeps row level security and the entity_isolation policy', () => {
    expect(withExtras.enableRLS).toBe(true);
    expect(withExtras.policies.map((p) => p.name)).toEqual(['entity_isolation']);
  });
});
