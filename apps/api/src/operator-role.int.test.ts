import { readdir, readFile } from 'node:fs/promises';
import { ownerPool, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { operatorEntityId } from '@app/platform/application';
import { afterAll, describe, expect, it } from 'vitest';
import { composePlatform, noMail, operatorRole } from './composition-root.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();
const migrations = new URL('../../../packages/database/migrations/', import.meta.url);

afterAll(async () => {
  await close();
  await owner.end();
});

async function migrationSql(name: string) {
  const folder = (await readdir(migrations)).find((entry) => entry.endsWith(`_${name}`));
  if (!folder) throw new Error(`No migration ${name}`);
  return readFile(new URL(`${folder}/migration.sql`, migrations), 'utf8');
}

describe('grant-operator-regulations migration', () => {
  it('gives the existing operator role the new capabilities, and no other role any (CA2)', async () => {
    const grant = await migrationSql('grant-operator-regulations');
    await composePlatform(db, noMail).ensureOperatorEntity();
    const client = await owner.connect();
    const capabilitiesIn = async (entityId: string) => {
      const { rows } = await client.query<{ capability: string }>(
        'select capability from role_capabilities where entity_id = $1 order by capability',
        [entityId],
      );
      return rows.map((row) => row.capability);
    };
    const [otherEntity, otherRole] = [newId(), newId()];
    try {
      // The state before the feature, rolled back: other tests share the operator role.
      await client.query('begin');
      await client.query(
        `delete from role_capabilities where entity_id = $1 and capability like 'regulations:%'`,
        [operatorEntityId],
      );
      await client.query('insert into entities (entity_id, name) values ($1, $2)', [
        otherEntity,
        'Alcaldía',
      ]);
      await client.query('insert into roles (id, entity_id, name) values ($1, $2, $3)', [
        otherRole,
        otherEntity,
        'Operador',
      ]);
      await client.query(
        `insert into role_capabilities (entity_id, role_id, capability) values ($1, $2, 'operator:access')`,
        [otherEntity, otherRole],
      );

      await client.query(grant);
      await client.query(grant);

      expect(await capabilitiesIn(operatorEntityId)).toEqual([...operatorRole.capabilities].sort());
      expect(await capabilitiesIn(otherEntity)).toEqual(['operator:access']);
    } finally {
      await client.query('rollback');
      client.release();
    }
  });
});
