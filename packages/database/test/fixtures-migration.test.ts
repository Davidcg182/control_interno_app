import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const packageRoot = resolve(import.meta.dirname, '..');

function migrationFiles(folder: string): { name: string; sql: string }[] {
  const root = join(packageRoot, folder);
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({
      name: entry.name,
      sql: readFileSync(join(root, entry.name, 'migration.sql'), 'utf8'),
    }));
}

describe('migrations generated from entityScopedTable', () => {
  it('create the column, enable RLS and add the policy in one migration', () => {
    const creating = migrationFiles('test/fixtures/migrations').filter((m) =>
      m.sql.includes('CREATE TABLE "isolation_probes"'),
    );

    expect(creating).toHaveLength(1);
    const sql = creating[0]?.sql ?? '';
    expect(sql).toContain('"entity_id" uuid NOT NULL');
    expect(sql).toContain('ALTER TABLE "isolation_probes" ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('CREATE POLICY "entity_isolation" ON "isolation_probes"');
  });

  it('never leak the test table into the real migration history', () => {
    const leaking = migrationFiles('migrations').filter((m) => m.sql.includes('isolation_probes'));

    expect(leaking.map((m) => m.name)).toEqual([]);
  });
});
