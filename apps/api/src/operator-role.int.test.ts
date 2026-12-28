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

const headCapabilities = [
  'platform:form_template:annul',
  'platform:form_template:read',
  'platform:form_template:register',
  'platform:role:assign',
  'regulations:access',
  'regulations:document:annul',
  'regulations:document:read',
  'regulations:document:register',
  'regulations:document:retire',
  'regulations:request:create',
  'regulations:request:read',
];

describe('the migrations that grant the later capabilities to the roles that already exist (CA2)', () => {
  it('give the operator and the heads of control theirs, and no other role any', async () => {
    const grants = [
      await migrationSql('grant-operator-regulations'),
      await migrationSql('grant-regulation-requests'),
      await migrationSql('grant-forms-and-documents'),
      await migrationSql('grant-entity-deactivate'),
    ];
    await composePlatform(db, noMail).ensureOperatorEntity();
    const client = await owner.connect();
    const capabilitiesOf = async (entityId: string, roleId?: string) => {
      const { rows } = await client.query<{ capability: string }>(
        `select capability from role_capabilities
          where entity_id = $1 and ($2::uuid is null or role_id = $2) order by capability`,
        [entityId, roleId ?? null],
      );
      return rows.map((row) => row.capability);
    };
    const entityId = newId();
    const plantRole = async (name: string, capability: string) => {
      const roleId = newId();
      await client.query('insert into roles (id, entity_id, name) values ($1, $2, $3)', [
        roleId,
        entityId,
        name,
      ]);
      await client.query(
        'insert into role_capabilities (entity_id, role_id, capability) values ($1, $2, $3)',
        [entityId, roleId, capability],
      );
      return roleId;
    };
    try {
      // The state before the features, rolled back: other tests share the operator role.
      await client.query('begin');
      await client.query(
        `delete from role_capabilities where entity_id = $1
            and (capability like 'regulations:%' or capability = 'operator:entity:deactivate')`,
        [operatorEntityId],
      );
      await client.query('insert into entities (entity_id, name) values ($1, $2)', [
        entityId,
        'Alcaldía',
      ]);
      const impostor = await plantRole('Operador', 'operator:access');
      const head = await plantRole('Jefa de la oficina', 'platform:role:assign');
      const auditor = await plantRole('Auditor', 'audits:access');

      for (const grant of [...grants, ...grants]) await client.query(grant);

      expect(await capabilitiesOf(operatorEntityId)).toEqual([...operatorRole.capabilities].sort());
      expect(await capabilitiesOf(entityId, head)).toEqual(headCapabilities);
      expect(await capabilitiesOf(entityId, impostor)).toEqual(['operator:access']);
      expect(await capabilitiesOf(entityId, auditor)).toEqual(['audits:access']);
    } finally {
      await client.query('rollback');
      client.release();
    }
  });
});
