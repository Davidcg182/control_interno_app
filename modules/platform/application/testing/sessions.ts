import { createHash } from 'node:crypto';
import { registerUser } from '../register-user.ts';
import { auditorRoleOf, type InMemoryPlatform, plantEntity } from './in-memory-platform.ts';

export const testIssuer = 'https://idp.test/realms/control-interno';

export const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex');

export async function plantActiveUser(
  platform: InMemoryPlatform,
  entityName: string,
  subject: string,
) {
  const entityId = await plantEntity(platform, entityName);
  const result = await registerUser(
    { users: platform.users, roles: platform.roles },
    {
      entityId,
      displayName: subject,
      issuer: testIssuer,
      subject,
      roleId: auditorRoleOf(platform, entityId),
    },
  );
  if (!result.ok) throw new Error(result.error);
  return { entityId, userId: result.value.userId, subject };
}

// The head of control of an entity already planted: the only one who creates audits.
export async function plantHeadUser(platform: InMemoryPlatform, entityId: string, subject: string) {
  const role = platform.store.roles.find(
    (r) => r.entityId === entityId && r.name === 'Jefe de Control',
  );
  if (!role) throw new Error(`Entity ${entityId} has no head role`);
  const result = await registerUser(
    { users: platform.users, roles: platform.roles },
    { entityId, displayName: subject, issuer: testIssuer, subject, roleId: role.id },
  );
  if (!result.ok) throw new Error(result.error);
  return { entityId, userId: result.value.userId, subject };
}

export function fakeClock(start = new Date('2026-12-02T08:00:00Z')) {
  let current = start;
  return {
    now: () => current,
    advanceMinutes: (minutes: number) => {
      current = new Date(current.getTime() + minutes * 60_000);
    },
  };
}
