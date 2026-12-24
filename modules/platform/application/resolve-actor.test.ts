import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { operatorEntityId } from '../domain/operator.ts';
import { createRole } from './create-role.ts';
import { provisionEntity } from './provision-entity.ts';
import { disableUser } from './disable-user.ts';
import { registerUser } from './register-user.ts';
import { resolveActor } from './resolve-actor.ts';
import { auditorTemplate, auditsCatalog, testCatalogs } from './testing/catalogs.ts';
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
  roleId?: string,
) {
  const result = await registerUser(
    { users: platform.users, roles: platform.roles },
    {
      entityId,
      displayName: subject,
      issuer,
      subject,
      ...(roleId === undefined ? {} : { roleId }),
    },
  );
  if (!result.ok) throw new Error(result.error);
  return result.value.userId;
}

const resolve = (platform: InMemoryPlatform, subject: string, catalogs = testCatalogs) =>
  resolveActor(
    { identities: platform.identities, users: platform.users, roles: platform.roles, catalogs },
    { issuer, subject },
  );

describe('resolveActor', () => {
  it('returns the user, its entity, its role capabilities and its visible modules', async () => {
    const platform = createInMemoryPlatform();
    const entityA = await plantEntity(platform, 'A');
    const userId = await plantUser(platform, entityA, 'sub-ana', auditorRoleOf(platform, entityA));

    const actor = await resolve(platform, 'sub-ana');

    if (!actor.ok) throw new Error(actor.error);
    expect(actor.value.userId).toBe(userId);
    expect(actor.value.displayName).toBe('sub-ana');
    expect(actor.value.entityId).toBe(entityA);
    expect([...actor.value.capabilities].sort()).toEqual([...auditorTemplate.capabilities].sort());
    expect(actor.value.modules).toEqual(['audits']);
  });

  it('resolves each identity to its own entity', async () => {
    const platform = createInMemoryPlatform();
    const entityA = await plantEntity(platform, 'A');
    const entityB = await plantEntity(platform, 'B');
    await plantUser(platform, entityA, 'sub-a', auditorRoleOf(platform, entityA));
    await plantUser(platform, entityB, 'sub-b', auditorRoleOf(platform, entityB));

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
    const userId = await plantUser(platform, entityA, 'sub-ana', auditorRoleOf(platform, entityA));

    const disabled = await disableUser({ users: platform.users }, { entityId: entityA, userId });

    expect(disabled).toEqual({ ok: true, value: undefined });
    expect(await resolve(platform, 'sub-ana')).toEqual({ ok: false, error: 'unknown_identity' });
  });

  it('cannot disable a user of another entity', async () => {
    const platform = createInMemoryPlatform();
    const entityA = await plantEntity(platform, 'A');
    const entityB = await plantEntity(platform, 'B');
    const userId = await plantUser(platform, entityA, 'sub-ana');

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
    await plantUser(platform, entityA, 'sub-ana', signer.value.roleId);

    const actor = await resolve(platform, 'sub-ana');

    if (!actor.ok) throw new Error(actor.error);
    expect(actor.value.capabilities).toEqual([]);
    expect(actor.value.modules).toEqual([]);
  });

  it.each([
    ['nothing outside the internal entity', newId(), [], []],
    [
      'its capabilities in the internal entity',
      operatorEntityId,
      ['operator:access'],
      ['operator'],
    ],
  ])('grants an operator role %s', async (_case, entityId, capabilities, modules) => {
    const platform = createInMemoryPlatform();
    await provisionEntity(
      { entities: platform.entities, catalogs: testCatalogs, defaultRoles: [] },
      { name: 'Entidad', entityId },
    );
    const role = await createRole(
      { roles: platform.roles, catalogs: testCatalogs },
      { entityId, name: 'Operador', capabilities: ['operator:access'] },
    );
    if (!role.ok) throw new Error(role.error);
    await plantUser(platform, entityId, 'sub-olga', role.value.roleId);

    const actor = await resolve(platform, 'sub-olga');

    if (!actor.ok) throw new Error(actor.error);
    expect(actor.value.capabilities).toEqual(capabilities);
    expect(actor.value.modules).toEqual(modules);
  });

  it('gives a head of control the norms of its module, and nothing reserved to the operator (CA2)', async () => {
    const platform = createInMemoryPlatform();
    const entityId = await plantEntity(platform, 'A');
    const role = await createRole(
      { roles: platform.roles, catalogs: testCatalogs },
      {
        entityId,
        name: 'Jefe con reservadas',
        capabilities: [
          'regulations:access',
          'regulations:request:create',
          'regulations:request:resolve',
          'regulations:source:reactivate',
        ],
      },
    );
    if (!role.ok) throw new Error(role.error);
    await plantUser(platform, entityId, 'sub-jefe', role.value.roleId);

    const actor = await resolve(platform, 'sub-jefe');

    if (!actor.ok) throw new Error(actor.error);
    expect(actor.value.capabilities).toEqual(['regulations:access', 'regulations:request:create']);
    expect(actor.value.modules).toEqual(['regulations']);
  });

  it.each([
    ['nothing outside the internal entity', newId(), ['procurement:access'], ['procurement']],
    [
      'everything in the internal entity',
      operatorEntityId,
      ['procurement:access', 'procurement:catalog:edit'],
      ['procurement'],
    ],
  ])(
    'grants the capabilities a catalog reserves to operators: %s',
    async (_case, entityId, capabilities, modules) => {
      const platform = createInMemoryPlatform();
      const catalogs = [
        {
          module: 'procurement',
          capabilities: ['procurement:access', 'procurement:catalog:edit'],
          operatorOnly: ['procurement:catalog:edit'],
        },
      ];
      await provisionEntity(
        { entities: platform.entities, catalogs, defaultRoles: [] },
        { name: 'Entidad', entityId },
      );
      const role = await createRole(
        { roles: platform.roles, catalogs },
        {
          entityId,
          name: 'Editor',
          capabilities: ['procurement:access', 'procurement:catalog:edit'],
        },
      );
      if (!role.ok) throw new Error(role.error);
      await plantUser(platform, entityId, 'sub-olga', role.value.roleId);

      const actor = await resolve(platform, 'sub-olga', catalogs);

      if (!actor.ok) throw new Error(actor.error);
      expect(actor.value.capabilities).toEqual(capabilities);
      expect(actor.value.modules).toEqual(modules);
    },
  );
});
