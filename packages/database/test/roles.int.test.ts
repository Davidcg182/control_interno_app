import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, describe, expect, inject, it } from 'vitest';
import { bootstrapRoles } from '../scripts/bootstrap-roles.ts';
import { runMigrations } from '../scripts/migrate.ts';
import { verifyRoles } from '../scripts/verify-roles.ts';
import { ownerPool, withDatabase } from './harness.ts';

const packageRoot = resolve(import.meta.dirname, '..');
const owner = ownerPool();

afterAll(() => owner.end());

function runVerifyRolesCli(databaseUrl: string): { status: number | null; stderr: string } {
  const result = spawnSync(process.execPath, [resolve(packageRoot, 'scripts/verify-roles.ts')], {
    env: {
      PATH: process.env.PATH,
      DATABASE_OWNER_URL: inject('ownerUrl'),
      DATABASE_URL: databaseUrl,
    },
    encoding: 'utf8',
  });
  return { status: result.status, stderr: result.stderr };
}

describe('database roles after setup', () => {
  it('gives app_runtime login and nothing that bypasses or administers RLS', async () => {
    const { rows } = await owner.query(
      `select rolcanlogin, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolinherit
         from pg_roles where rolname = 'app_runtime'`,
    );

    expect(rows).toEqual([
      {
        rolcanlogin: true,
        rolsuper: false,
        rolbypassrls: false,
        rolcreatedb: false,
        rolcreaterole: false,
        rolinherit: false,
      },
    ]);
  });

  it('leaves app_runtime owning no relation', async () => {
    const { rows } = await owner.query<{ count: string }>(
      `select count(*) from pg_class where relowner = 'app_runtime'::regrole`,
    );

    expect(rows[0]?.count).toBe('0');
  });

  it('installs pgvector', async () => {
    const { rows } = await owner.query(`select extname from pg_extension where extname = 'vector'`);

    expect(rows).toEqual([{ extname: 'vector' }]);
  });

  it('can be repeated without changes', async () => {
    await bootstrapRoles(inject('ownerUrl'), inject('runtimeUrl'));
    await runMigrations(inject('ownerUrl'), {
      migrationsFolder: resolve(packageRoot, 'migrations'),
    });

    const runtime = new pg.Client({ connectionString: inject('runtimeUrl') });
    await runtime.connect();
    const { rows } = await runtime.query<{ current_user: string }>('select current_user');
    await runtime.end();
    expect(rows[0]?.current_user).toBe('app_runtime');
  });
});

describe('verifyRoles', () => {
  it('passes with the owner and the runtime role', async () => {
    expect(await verifyRoles(inject('ownerUrl'), inject('runtimeUrl'))).toEqual([]);
  });

  it('rejects an application URL that logs in as the owner', async () => {
    const problems = await verifyRoles(inject('ownerUrl'), inject('ownerUrl'));

    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/same role/i),
        expect.stringMatching(/owns.*isolation_probes/i),
      ]),
    );
  });

  it('rejects an application URL that logs in as a superuser', async () => {
    const problems = await verifyRoles(inject('ownerUrl'), inject('superuserUrl'));

    expect(problems).toEqual(expect.arrayContaining([expect.stringMatching(/superuser/i)]));
  });

  it('exits non-zero from the command line and names the cause', () => {
    const passing = runVerifyRolesCli(inject('runtimeUrl'));
    const failing = runVerifyRolesCli(inject('ownerUrl'));

    expect(passing.status).toBe(0);
    expect(failing.status).not.toBe(0);
    expect(failing.stderr).toMatch(/same role/i);
  });
});

describe('verifyRoles over SECURITY DEFINER functions', () => {
  it('fails on one without a fixed search_path and on one that PUBLIC can execute', async () => {
    const database = 'verify_roles_functions';
    const superuser = new pg.Client({ connectionString: inject('superuserUrl') });
    await superuser.connect();
    await superuser.query(`create database ${database} owner app_owner`);
    const scratchOwner = new pg.Client({
      connectionString: withDatabase(inject('ownerUrl'), database),
    });
    await scratchOwner.connect();
    await scratchOwner.query(
      `create function no_search_path() returns int language sql security definer as 'select 1'`,
    );
    await scratchOwner.query('revoke all on function no_search_path() from public');
    await scratchOwner.query(
      `create function public_execute() returns int language sql security definer
         set search_path = public, pg_temp as 'select 1'`,
    );
    await scratchOwner.query(
      `create function invoker_is_fine() returns int language sql as 'select 1'`,
    );
    await scratchOwner.end();

    const problems = await verifyRoles(
      withDatabase(inject('ownerUrl'), database),
      withDatabase(inject('runtimeUrl'), database),
    );
    await superuser.query(`drop database ${database}`);
    await superuser.end();

    expect(problems).toEqual([
      expect.stringMatching(/^no_search_path: .*search_path/),
      expect.stringMatching(/^public_execute: .*PUBLIC/),
    ]);
  });
});
