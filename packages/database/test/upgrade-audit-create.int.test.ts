import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import pg from 'pg';
import { afterAll, expect, inject, it, onTestFinished } from 'vitest';
import { runMigrations } from '../scripts/migrate.ts';
import { withDatabase } from './harness.ts';

const migrations = resolve(import.meta.dirname, '../migrations');
const database = 'upgrade_f1_01';
const ownerUrl = withDatabase(inject('ownerUrl'), database);
const superuser = new pg.Client({ connectionString: inject('superuserUrl') });

afterAll(async () => {
  await superuser.query(`drop database if exists ${database}`);
  await superuser.end();
});

const entity = '0190f3c1-0000-7000-8000-00000000000a';
const id = (n: number) => `0190f3c1-0000-7000-8000-0000000002${String(n).padStart(2, '0')}`;

const granted = {
  // The head is who may assign roles, whatever the role is called.
  Jefatura: [
    'platform:role:assign',
    'audits:audit:create',
    'audits:audit:update',
    'audits:participant:assign',
  ],
  Auditor: ['audits:audit:create', 'audits:audit:update', 'audits:participant:assign'],
  Apoyo: ['audits:audit:create', 'audits:audit:read'],
};

it('leaves creating audits, and editing any of them, only to the roles of a head (F1-01)', async () => {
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
    if (folder < '20261231002209_audit-create-head-only') {
      await cp(join(migrations, folder), join(before, folder), { recursive: true });
    }
  }
  await runMigrations(ownerUrl, { migrationsFolder: before });
  await rm(before, { recursive: true });
  const owner = new pg.Client({ connectionString: ownerUrl });
  await owner.connect();
  onTestFinished(() => owner.end());
  await owner.query('insert into entities (entity_id, name) values ($1, $2)', [entity, 'Alcaldía']);
  for (const [index, [name, capabilities]] of Object.entries(granted).entries()) {
    await owner.query('insert into roles (id, entity_id, name) values ($1, $2, $3)', [
      id(index),
      entity,
      name,
    ]);
    await owner.query(
      `insert into role_capabilities (entity_id, role_id, capability)
       select $1, $2, unnest($3::text[])`,
      [entity, id(index), capabilities],
    );
  }

  await runMigrations(ownerUrl, { migrationsFolder: migrations });

  const { rows } = await owner.query<{ name: string; capabilities: string[] }>(
    `select r.name, array_agg(rc.capability order by rc.capability) as capabilities
       from roles r join role_capabilities rc on rc.role_id = r.id
      group by r.name`,
  );
  expect(Object.fromEntries(rows.map((r) => [r.name, r.capabilities]))).toEqual({
    // The annual plan too, since the F1-04 migration, and the checklist since the F2-01 one.
    Jefatura: [
      'audits:annual_plan:annul',
      'audits:annual_plan:read',
      'audits:annual_plan:register',
      'audits:audit:create',
      'audits:audit:update',
      'audits:audit:update_all',
      'audits:checklist:update',
      'audits:participant:assign',
      'platform:role:assign',
    ],
    Auditor: ['audits:audit:update', 'audits:checklist:update', 'audits:participant:assign'],
    Apoyo: ['audits:audit:read'],
  });
}, 60_000);
