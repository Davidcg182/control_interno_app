import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import pg from 'pg';
import { afterAll, expect, inject, it, onTestFinished } from 'vitest';
import { runMigrations } from '../scripts/migrate.ts';
import { withDatabase } from './harness.ts';

const migrations = resolve(import.meta.dirname, '../migrations');
const database = 'upgrade_f0_21';
const ownerUrl = withDatabase(inject('ownerUrl'), database);
const superuser = new pg.Client({ connectionString: inject('superuserUrl') });

afterAll(async () => {
  await superuser.query(`drop database if exists ${database}`);
  await superuser.end();
});

const entity = '0190f3c1-0000-7000-8000-00000000000a';
const id = (n: number) => `0190f3c1-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`;

it('gives an id to the retirements registered by command and keeps their signature (F0-21)', async () => {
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
    if (folder < '20261224161711') {
      await cp(join(migrations, folder), join(before, folder), { recursive: true });
    }
  }
  await runMigrations(ownerUrl, { migrationsFolder: before });
  await rm(before, { recursive: true });
  const owner = new pg.Client({ connectionString: ownerUrl });
  await owner.connect();
  onTestFinished(() => owner.end());
  await owner.query('insert into entities (entity_id, name) values ($1, $2)', [entity, 'Alcaldía']);
  await owner.query(
    `insert into entity_documents (id, entity_id, code, title, kind)
     values ($1, $2, 'PR-EM-01', 'Procedimiento', 'procedure')`,
    [id(1), entity],
  );
  await owner.query(
    `insert into entity_document_retirements (entity_id, document_id, retired_from, retired_by, note)
     values ($1, $2, '2026-01-01', 'Operador', 'x'), ($1, $2, '2027-01-01', 'Operador', 'y')`,
    [entity, id(1)],
  );

  await runMigrations(ownerUrl, { migrationsFolder: migrations });

  const { rows } = await owner.query<{ id: string }>(
    `select id, retired_by, retired_by_user_id from entity_document_retirements
      order by retired_from`,
  );
  await expect(
    owner.query(
      `insert into entity_document_retirements
         (entity_id, document_id, retired_from, retired_by, note)
       values ($1, $2, '2028-01-01', 'Operador', 'z')`,
      [entity, id(1)],
    ),
  ).rejects.toMatchObject({ code: '23502', column: 'id' });
  expect(rows).toEqual([
    { id: expect.any(String) as unknown, retired_by: 'Operador', retired_by_user_id: null },
    { id: expect.any(String) as unknown, retired_by: 'Operador', retired_by_user_id: null },
  ]);
  expect(rows[0]?.id).not.toBe(rows[1]?.id);
}, 60_000);
