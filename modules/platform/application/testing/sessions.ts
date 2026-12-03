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
      roleIds: [auditorRoleOf(platform, entityId)],
    },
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
