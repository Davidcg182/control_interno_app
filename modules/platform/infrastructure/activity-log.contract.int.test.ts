import { runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { afterAll } from 'vitest';
import { provisionEntity, registerUser } from '../application/index.ts';
import { describeActivityLogContract } from '../application/testing/activity-log-contract.ts';
import { createDrizzleActivityLog } from './drizzle-activity-log.ts';
import { createDrizzleEntityRepository } from './drizzle-entity-repository.ts';
import { createDrizzleRoleRepository } from './drizzle-role-repository.ts';
import { createDrizzleUserRepository } from './drizzle-user-repository.ts';

const { db, close } = runtimeDatabase();

afterAll(async () => {
  await close();
});

describeActivityLogContract('Drizzle over Postgres', () => ({
  activityLog: createDrizzleActivityLog(db),
  plantUser: async () => {
    const entity = await provisionEntity(
      { entities: createDrizzleEntityRepository(db), catalogs: [], defaultRoles: [] },
      { name: 'Alcaldía' },
    );
    if (!entity.ok) throw new Error(entity.error);
    const { entityId } = entity.value;
    const user = await registerUser(
      { users: createDrizzleUserRepository(db), roles: createDrizzleRoleRepository(db) },
      {
        entityId,
        displayName: 'Ana',
        issuer: 'https://idp.test/realms/control-interno',
        subject: newId(),
        roleIds: [],
      },
    );
    if (!user.ok) throw new Error(user.error);
    return { entityId, userId: user.value.userId };
  },
}));
