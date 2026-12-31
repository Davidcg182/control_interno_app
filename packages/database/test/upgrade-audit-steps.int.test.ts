import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import pg from 'pg';
import { afterAll, expect, inject, it, onTestFinished } from 'vitest';
import { runMigrations } from '../scripts/migrate.ts';
import { withDatabase } from './harness.ts';

const migrations = resolve(import.meta.dirname, '../migrations');
const database = 'upgrade_f1_03';
const ownerUrl = withDatabase(inject('ownerUrl'), database);
const superuser = new pg.Client({ connectionString: inject('superuserUrl') });

afterAll(async () => {
  await superuser.query(`drop database if exists ${database}`);
  await superuser.end();
});

const entity = '0190f3c1-0000-7000-8000-00000000000a';
const audit = '0190f3c1-0000-7000-8000-000000000301';

it('leaves the audits from before the steps with none completed (F1-03)', async () => {
  await superuser.connect();
  await superuser.query(`create database ${database} owner app_owner`);
  // As in the real databases, a superuser creates the extension.
  const extension = new pg.Client({
    connectionString: withDatabase(inject('superuserUrl'), database),
  });
  await extension.connect();
  await extension.query('create extension vector');
  await extension.end();
  const folders = await readdir(migrations);
  const added = folders.find((folder) => folder.endsWith('_audit-completed-steps'));
  if (!added) throw new Error('No audit-completed-steps migration');
  const before = await mkdtemp(join(tmpdir(), 'migrations-'));
  for (const folder of folders.filter((f) => f < added)) {
    await cp(join(migrations, folder), join(before, folder), { recursive: true });
  }
  await runMigrations(ownerUrl, { migrationsFolder: before });
  await rm(before, { recursive: true });
  const owner = new pg.Client({ connectionString: ownerUrl });
  await owner.connect();
  onTestFinished(() => owner.end());
  await owner.query('insert into entities (entity_id, name) values ($1, $2)', [entity, 'Alcaldía']);
  await owner.query(
    `insert into audits (id, entity_id, title, type) values ($1, $2, 'Contratación', 'internal_control')`,
    [audit, entity],
  );

  await runMigrations(ownerUrl, { migrationsFolder: migrations });

  const { rows } = await owner.query('select id, title, completed_steps from audits');
  expect(rows).toEqual([{ id: audit, title: 'Contratación', completed_steps: 0 }]);
}, 60_000);
