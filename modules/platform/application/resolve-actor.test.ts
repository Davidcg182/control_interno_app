import { describe, expect, it } from 'vitest';
import { createRole } from './create-role.ts';
import { disableUser } from './disable-user.ts';
import { registerUser } from './register-user.ts';
import { resolveActor } from './resolve-actor.ts';
import { auditsCatalog, testCatalogs } from './testing/catalogs.ts';
import {
  auditorRoleOf,
  createInMemoryPlatform,
  type InMemoryPlatform,
  plantEntity,
} from './testing/in-memory-platform.ts';

const issuer = 'https://idp.test/realms/control-interno';

async function plantUser(
  platform: InMemoryPlatform,
  entityId: string,
  subject: string,
  roleIds: string[],
) {
  const result = await registerUser(
    { users: platform.users, roles: platform.roles },
    { entityId, displayName: subject, issuer, subject, roleIds },
  );
  if (!result.ok) throw new Error(result.error);
  return result.value.userId;
}

const resolve = (platform: InMemoryPlatform, subject: string, catalogs = testCatalogs) =>
  resolveActor(
    { identities: platform.identities, roles: platform.roles, catalogs },
    { issuer, subject },
  );

describe('resolveActor', () => {
  it('returns the user, its entity, the union of its role capabilities and its visible modules', async () => {
    const platform = createInMemoryPlatform();
    const entityA = await plantEntity(platform, 'A');
    const reader = await createRole(
      { roles: platform.roles, catalogs: testCatalogs },
      { entityId: entityA, name: 'Lector', capabilities: ['audits:access', 'audits:audit:read'] },
    );
    if (!reader.ok) throw new Error(reader.error);
    const userId = await plantUser(platform, entityA, 'sub-ana', [
      auditorRoleOf(platform, entityA),
      reader.value.roleId,
    ]);

    const actor = await resolve(platform, 'sub-ana');

    if (!actor.ok) throw new Error(actor.error);
    expect(actor.value.userId).toBe(userId);
    expect(actor.value.entityId).toBe(entityA);
    expect([...actor.value.capabilities].sort()).toEqual([
      'audits:access',
      'audits:audit:create',
      'audits:audit:read',
      'audits:audit:update',
    ]);
    expect(actor.value.modules).toEqual(['audits']);
  });

  it('resolves each identity to its own entity', async () => {
    const platform = createInMemoryPlatform();
    const entityA = await plantEntity(platform, 'A');
    const entityB = await plantEntity(platform, 'B');
    await plantUser(platform, entityA, 'sub-a', [auditorRoleOf(platform, entityA)]);
    await plantUser(platform, entityB, 'sub-b', [auditorRoleOf(platform, entityB)]);

    const actorA = await resolve(platform, 'sub-a');
    const actorB = await resolve(platform, 'sub-b');

    expect(actorA.ok && actorA.value.entityId).toBe(entityA);
    expect(actorB.ok && actorB.value.entityId).toBe(entityB);
  });

  it('does not resolve an unknown identity', async () => {
    const platform = createInMemoryPlatform();

    expect(await resolve(platform, 'nobody')).toEqual({ ok: false, error: 'unknown_identity' });
  });

  it('does not resolve a disabled user', async () => {
    const platform = createInMemoryPlatform();
    const entityA = await plantEntity(platform, 'A');
    const userId = await plantUser(platform, entityA, 'sub-ana', [
      auditorRoleOf(platform, entityA),
    ]);

    const disabled = await disableUser({ users: platform.users }, { entityId: entityA, userId });

    expect(disabled).toEqual({ ok: true, value: undefined });
    expect(await resolve(platform, 'sub-ana')).toEqual({ ok: false, error: 'unknown_identity' });
  });

  it('cannot disable a user of another entity', async () => {
    const platform = createInMemoryPlatform();
    const entityA = await plantEntity(platform, 'A');
    const entityB = await plantEntity(platform, 'B');
    const userId = await plantUser(platform, entityA, 'sub-ana', []);

    const result = await disableUser({ users: platform.users }, { entityId: entityB, userId });

    expect(result).toEqual({ ok: false, error: 'unknown_user' });
    expect((await resolve(platform, 'sub-ana')).ok).toBe(true);
  });

  it('ignores a stored capability that the catalog no longer lists', async () => {
    const platform = createInMemoryPlatform();
    const entityA = await plantEntity(platform, 'A');
    const withSigning = [
      { ...auditsCatalog, capabilities: [...auditsCatalog.capabilities, 'audits:report:sign'] },
    ];
    const signer = await createRole(
      { roles: platform.roles, catalogs: withSigning },
      { entityId: entityA, name: 'Firmante', capabilities: ['audits:report:sign'] },
    );
    if (!signer.ok) throw new Error(signer.error);
    await plantUser(platform, entityA, 'sub-ana', [signer.value.roleId]);

    const actor = await resolve(platform, 'sub-ana');

    if (!actor.ok) throw new Error(actor.error);
    expect(actor.value.capabilities).toEqual([]);
    expect(actor.value.modules).toEqual([]);
  });
});
