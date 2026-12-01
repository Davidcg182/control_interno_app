import pg from 'pg';
import { afterAll, describe, expect, inject, it } from 'vitest';
import { findUnprotectedTables } from '../scripts/rls-sweep.ts';
import { verifyRoles } from '../scripts/verify-roles.ts';
import { ownerPool } from './harness.ts';

const owner = ownerPool();

afterAll(() => owner.end());

function withDatabase(url: string, database: string): string {
  const target = new URL(url);
  target.pathname = `/${database}`;
  return target.toString();
}

describe('RLS sweep over every table with entity_id', () => {
  it('finds nothing unprotected in the migrated database', async () => {
    expect(await findUnprotectedTables(owner)).toEqual([]);
  });

  it('reports a table without RLS, without a policy, or with a policy that ignores the entity', async () => {
    const client = await owner.connect();
    try {
      await client.query('begin');
      await client.query('create table sweep_no_rls (entity_id uuid not null)');
      await client.query('create table sweep_no_policy (entity_id uuid not null)');
      await client.query('alter table sweep_no_policy enable row level security');
      await client.query('create table sweep_open_policy (entity_id uuid not null)');
      await client.query('alter table sweep_open_policy enable row level security');
      await client.query('create policy open on sweep_open_policy using (true)');

      const unprotected = await findUnprotectedTables(client);

      expect(unprotected).toEqual([
        expect.stringMatching(/^sweep_no_policy: .*no policy/),
        expect.stringMatching(/^sweep_no_rls: .*row level security is disabled/),
        expect.stringMatching(/^sweep_open_policy: .*no policy/),
      ]);
    } finally {
      await client.query('rollback');
      client.release();
    }
  });

  it('makes verify-roles fail when an unprotected table exists', async () => {
    const database = 'verify_roles_sweep';
    const superuser = new pg.Client({ connectionString: inject('superuserUrl') });
    await superuser.connect();
    await superuser.query(`create database ${database} owner app_owner`);
    const scratchOwner = new pg.Client({
      connectionString: withDatabase(inject('ownerUrl'), database),
    });
    await scratchOwner.connect();
    await scratchOwner.query('create table leaky (entity_id uuid not null)');
    await scratchOwner.end();

    const problems = await verifyRoles(
      withDatabase(inject('ownerUrl'), database),
      withDatabase(inject('runtimeUrl'), database),
    );
    await superuser.query(`drop database ${database}`);
    await superuser.end();

    expect(problems).toEqual([expect.stringMatching(/^leaky: .*row level security is disabled/)]);
  });
});
