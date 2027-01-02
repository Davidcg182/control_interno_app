import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import pg from 'pg';
import { afterAll, expect, inject, it, onTestFinished } from 'vitest';
import { runMigrations } from '../scripts/migrate.ts';
import { withDatabase } from './harness.ts';

const migrations = resolve(import.meta.dirname, '../migrations');
const database = 'upgrade_f2_01';
const ownerUrl = withDatabase(inject('ownerUrl'), database);
const superuser = new pg.Client({ connectionString: inject('superuserUrl') });

afterAll(async () => {
  await superuser.query(`drop database if exists ${database}`);
  await superuser.end();
});

const entity = '0190f3c1-0000-7000-8000-00000000000a';
const operators = '00000000-0000-7000-8000-0000000000ff';
const id = (n: number) => `0190f3c1-0000-7000-8000-0000000003${String(n).padStart(2, '0')}`;
const added = 'audits:checklist:update';

const granted: [entityId: string, name: string, capabilities: string[], receives: boolean][] = [
  [entity, 'Jefatura', ['platform:role:assign', 'audits:audit:read', 'audits:audit:update'], true],
  [entity, 'Auditor', ['audits:audit:read', 'audits:audit:update'], true],
  [entity, 'Auxiliar', ['audits:access', 'audits:audit:read'], true],
  [entity, 'Consulta', ['audits:access', 'audits:audit:read'], false],
  [entity, 'Contratación', ['platform:role:read'], false],
  [operators, 'Auxiliar', ['audits:audit:read'], false],
  [operators, 'Operador', ['audits:audit:update'], false],
];

it('lets whoever edits audits and the assistants write the checklist, and nobody else (F2-01)', async () => {
  await superuser.connect();
  await superuser.query(`create database ${database} owner app_owner`);
  // As in the real databases, a superuser creates the extension.
  const extension = new pg.Client({
    connectionString: withDatabase(inject('superuserUrl'), database),
  });
  await extension.connect();
  await extension.query('create extension vector');
  await extension.end();
  const before = await mkdtemp(join(tmpdir(), 'migrations-'));
  for (const folder of await readdir(migrations)) {
    if (!/_(checklist-items|grant-checklist-update)$/.test(folder)) {
      await cp(join(migrations, folder), join(before, folder), { recursive: true });
    }
  }
  await runMigrations(ownerUrl, { migrationsFolder: before });
  await rm(before, { recursive: true });
  const owner = new pg.Client({ connectionString: ownerUrl });
  await owner.connect();
  onTestFinished(() => owner.end());
  await owner.query(
    `insert into entities (entity_id, name) values ($1, 'Alcaldía'), ($2, 'Operadores')
     on conflict do nothing`,
    [entity, operators],
  );
  for (const [index, [entityId, name, capabilities]] of granted.entries()) {
    await owner.query('insert into roles (id, entity_id, name) values ($1, $2, $3)', [
      id(index),
      entityId,
      name,
    ]);
    await owner.query(
      `insert into role_capabilities (entity_id, role_id, capability)
       select $1, $2, unnest($3::text[])`,
      [entityId, id(index), capabilities],
    );
  }

  await runMigrations(ownerUrl, { migrationsFolder: migrations });

  const { rows } = await owner.query<{ role_id: string; capabilities: string[] }>(
    `select role_id, array_agg(capability order by capability) as capabilities
       from role_capabilities group by role_id`,
  );
  const now = Object.fromEntries(rows.map((r) => [r.role_id, r.capabilities]));
  for (const [index, [, , capabilities, receives]] of granted.entries()) {
    expect(now[id(index)]).toEqual([...capabilities, ...(receives ? [added] : [])].sort());
  }
}, 60_000);
