import { describe, expect, it } from 'vitest';
import { linkExternalIdentity } from './link-external-identity.ts';
import { registerUser } from './register-user.ts';
import {
  auditorRoleOf,
  createInMemoryPlatform,
  plantEntity,
} from './testing/in-memory-platform.ts';

const issuer = 'https://idp.test/realms/control-interno';

describe('registerUser', () => {
  const setup = async () => {
    const platform = createInMemoryPlatform();
    const entityA = await plantEntity(platform, 'A');
    const entityB = await plantEntity(platform, 'B');
    const register = (entityId: string, subject: string, roleIds: string[]) =>
      registerUser(
        { users: platform.users, roles: platform.roles },
        { entityId, displayName: 'Ana Prueba', issuer, subject, roleIds },
      );
    return { platform, entityA, entityB, register };
  };

  it('saves the user, links the identity and assigns roles of its own entity', async () => {
    const { platform, entityA, register } = await setup();
    const roleId = auditorRoleOf(platform, entityA);

    const result = await register(entityA, 'sub-ana', [roleId]);

    if (!result.ok) throw new Error(result.error);
    const { userId } = result.value;
    expect(platform.store.users.map((u) => [u.id, u.entityId, u.displayName, u.status])).toEqual([
      [userId, entityA, 'Ana Prueba', 'active'],
    ]);
    expect(platform.store.identities).toEqual([
      { entityId: entityA, userId, issuer, subject: 'sub-ana' },
    ]);
    expect(platform.store.assignments).toEqual([{ entityId: entityA, userId, roleId }]);
  });

  it('rejects a role of another entity and saves nothing', async () => {
    const { platform, entityA, entityB, register } = await setup();

    const result = await register(entityA, 'sub-ana', [auditorRoleOf(platform, entityB)]);

    expect(result).toEqual({ ok: false, error: 'unknown_role' });
    expect(platform.store.users).toEqual([]);
    expect(platform.store.identities).toEqual([]);
  });

  it('rejects an identity already linked in any entity and saves nothing', async () => {
    const { platform, entityA, entityB, register } = await setup();
    await register(entityA, 'sub-ana', [auditorRoleOf(platform, entityA)]);

    const result = await register(entityB, 'sub-ana', [auditorRoleOf(platform, entityB)]);

    expect(result).toEqual({ ok: false, error: 'identity_already_linked' });
    expect(platform.store.users.map((u) => u.entityId)).toEqual([entityA]);
    expect(platform.store.assignments.map((a) => a.entityId)).toEqual([entityA]);
  });
});

describe('linkExternalIdentity', () => {
  it('adds a second identity to the same user', async () => {
    const platform = createInMemoryPlatform();
    const entityA = await plantEntity(platform, 'A');
    const registered = await registerUser(
      { users: platform.users, roles: platform.roles },
      { entityId: entityA, displayName: 'Ana', issuer, subject: 'sub-ana', roleIds: [] },
    );
    if (!registered.ok) throw new Error(registered.error);
    const { userId } = registered.value;

    const result = await linkExternalIdentity(
      { users: platform.users },
      { entityId: entityA, userId, issuer: 'https://other-idp.test', subject: 'ana@other' },
    );

    expect(result).toEqual({ ok: true, value: undefined });
    expect(platform.store.identities.filter((i) => i.userId === userId)).toHaveLength(2);
  });

  it('does not find a user of another entity', async () => {
    const platform = createInMemoryPlatform();
    const entityA = await plantEntity(platform, 'A');
    const entityB = await plantEntity(platform, 'B');
    const registered = await registerUser(
      { users: platform.users, roles: platform.roles },
      { entityId: entityA, displayName: 'Ana', issuer, subject: 'sub-ana', roleIds: [] },
    );
    if (!registered.ok) throw new Error(registered.error);

    const result = await linkExternalIdentity(
      { users: platform.users },
      { entityId: entityB, userId: registered.value.userId, issuer, subject: 'sub-other' },
    );

    expect(result).toEqual({ ok: false, error: 'unknown_user' });
    expect(platform.store.identities).toHaveLength(1);
  });
});
