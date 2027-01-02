import { withEntityContext } from '@app/database/client';
import { ownerPool, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { getTableName } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import {
  provisionEntity,
  recordActivity,
  registerUser,
  resolveActor,
} from '../application/index.ts';
import { auditorTemplate, testCatalogs } from '../application/testing/catalogs.ts';
import { createDrizzleActivityLog } from './drizzle-activity-log.ts';
import { createDrizzleEntityRepository } from './drizzle-entity-repository.ts';
import { createDrizzleRoleRepository } from './drizzle-role-repository.ts';
import { createDrizzleUserRepository } from './drizzle-user-repository.ts';
import {
  activityLogEntries,
  entities,
  entityStatusChanges,
  externalIdentities,
  roleCapabilities,
  roles,
  userRoles,
  users,
} from './platform.schema.ts';
import { createPostgresIdentityDirectory } from './postgres-identity-directory.ts';

const issuer = 'https://idp.test/realms/control-interno';
const { db, close } = runtimeDatabase();
const owner = ownerPool();
const ports = {
  entities: createDrizzleEntityRepository(db),
  roles: createDrizzleRoleRepository(db),
  users: createDrizzleUserRepository(db),
  identities: createPostgresIdentityDirectory(db),
  activityLog: createDrizzleActivityLog(db),
};
const platformTables = [
  entities,
  users,
  externalIdentities,
  roles,
  roleCapabilities,
  userRoles,
  activityLogEntries,
  entityStatusChanges,
];

afterAll(async () => {
  await close();
  await owner.end();
});

async function plantMunicipality(name: string) {
  const entity = await provisionEntity(
    { entities: ports.entities, catalogs: testCatalogs, defaultRoles: [auditorTemplate] },
    { name },
  );
  if (!entity.ok) throw new Error(entity.error);
  const { entityId } = entity.value;
  const { rows } = await owner.query<{ id: string }>(
    `select id from roles where entity_id = $1 and name = 'Auditor'`,
    [entityId],
  );
  const subject = newId();
  const user = await registerUser(ports, {
    entityId,
    displayName: `Auditor de ${name}`,
    issuer,
    subject,
    roleId: rows[0]?.id ?? '',
  });
  if (!user.ok) throw new Error(user.error);
  const userId = user.value.userId;
  await recordActivity(ports, {
    id: newId(),
    entityId,
    recordedBy: userId,
    origin: 'user',
    action: 'platform:user:registered',
  });
  for (const status of ['deactivated', 'active'] as const) {
    await ports.entities.setStatus({
      id: newId(),
      entityId,
      status,
      note: null,
      changedByUserId: newId(),
    });
  }
  return { entityId, userId, subject };
}

describe('two municipalities (beta case)', () => {
  it('resolves each auditor to its own entity with the audits capabilities', async () => {
    const a = await plantMunicipality('Alcaldía A');
    const b = await plantMunicipality('Alcaldía B');

    for (const town of [a, b]) {
      const actor = await resolveActor(
        { ...ports, catalogs: testCatalogs },
        { issuer, subject: town.subject },
      );
      expect(actor).toEqual({
        ok: true,
        value: {
          userId: town.userId,
          entityId: town.entityId,
          displayName: expect.stringContaining('Auditor de') as string,
          capabilities: [
            'audits:access',
            'audits:audit:read',
            'audits:audit:update',
            'audits:checklist:update',
            'audits:participant:assign',
          ],
          modules: ['audits'],
        },
      });
    }
  });

  it.each(platformTables.map((table) => [getTableName(table), table] as const))(
    'shows no row of B in %s from the context of A, even without a filter',
    async (name, table) => {
      const a = await plantMunicipality('Alcaldía A');
      const b = await plantMunicipality('Alcaldía B');

      const visible = await withEntityContext(db, a.entityId, (tx) => tx.select().from(table));
      const { rows } = await owner.query<{ n: number }>(
        `select count(*)::int as n from ${name} where entity_id = $1`,
        [b.entityId],
      );

      expect(rows[0]?.n).toBeGreaterThan(0);
      expect(visible.length).toBeGreaterThan(0);
      expect(visible.filter((row) => row.entityId !== a.entityId)).toEqual([]);
    },
  );
});
