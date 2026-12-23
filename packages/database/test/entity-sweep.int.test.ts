import pg from 'pg';
import { afterAll, describe, expect, inject, it } from 'vitest';
import { findTablesWithoutEntity, tablesWithoutEntity } from '../scripts/entity-sweep.ts';
import { verifyRoles } from '../scripts/verify-roles.ts';
import { ownerPool, withDatabase } from './harness.ts';

const owner = ownerPool();

afterAll(() => owner.end());

describe('sweep of tables without entity_id', () => {
  it('accepts only the closed list in the migrated database: the national corpus (CA12)', async () => {
    expect(tablesWithoutEntity).toEqual([
      'corpus_chunk_embeddings',
      'corpus_chunks',
      'corpus_source_retirements',
      'corpus_sources',
      'corpus_version_approvals',
      'corpus_version_dismissals',
      'corpus_versions',
    ]);
    expect(await findTablesWithoutEntity(owner)).toEqual([]);
  });

  it('reports a new table without entity_id outside the list', async () => {
    const client = await owner.connect();
    try {
      await client.query('begin');
      await client.query('create table sweep_shared_catalog (id uuid primary key)');

      expect(await findTablesWithoutEntity(client)).toEqual([
        'sweep_shared_catalog: has no entity_id and is not in the closed list of shared tables',
      ]);
    } finally {
      await client.query('rollback');
      client.release();
    }
  });

  it('makes verify-roles fail when such a table exists', async () => {
    const database = 'verify_roles_entity_sweep';
    const superuser = new pg.Client({ connectionString: inject('superuserUrl') });
    await superuser.connect();
    await superuser.query(`create database ${database} owner app_owner`);
    const scratchOwner = new pg.Client({
      connectionString: withDatabase(inject('ownerUrl'), database),
    });
    await scratchOwner.connect();
    await scratchOwner.query('create table shared_settings (id uuid primary key)');
    await scratchOwner.end();

    const problems = await verifyRoles(
      withDatabase(inject('ownerUrl'), database),
      withDatabase(inject('runtimeUrl'), database),
    );
    await superuser.query(`drop database ${database}`);
    await superuser.end();

    expect(problems).toEqual([expect.stringMatching(/^shared_settings: has no entity_id/)]);
  });
});
