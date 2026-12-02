import { describe, expect, it } from 'vitest';
import { createRole } from './create-role.ts';
import { testCatalogs } from './testing/catalogs.ts';
import { createInMemoryPlatform, plantEntity } from './testing/in-memory-platform.ts';

describe('createRole', () => {
  const setup = async () => {
    const platform = createInMemoryPlatform();
    const entityA = await plantEntity(platform, 'A');
    const entityB = await plantEntity(platform, 'B');
    const create = (entityId: string, name: string, capabilities: string[]) =>
      createRole(
        { roles: platform.roles, catalogs: testCatalogs },
        { entityId, name, capabilities },
      );
    return { platform, entityA, entityB, create };
  };

  it('saves a role whose capabilities are all in the catalog', async () => {
    const { platform, entityA, create } = await setup();

    const result = await create(entityA, 'Consulta', ['audits:access', 'audits:audit:read']);

    if (!result.ok) throw new Error(result.error);
    const saved = platform.store.roles.find((r) => r.id === result.value.roleId);
    expect(saved?.capabilities.map(String)).toEqual(['audits:access', 'audits:audit:read']);
  });

  it.each([
    ['a capability outside the catalog', ['audits:audit:delete'], 'unknown_capability'],
    ['a malformed capability', ['audits:manage'], 'malformed_capability'],
  ])('rejects %s and saves nothing', async (_case, capabilities, error) => {
    const { platform, entityA, create } = await setup();
    const before = platform.store.roles.length;

    expect(await create(entityA, 'Rara', capabilities)).toEqual({ ok: false, error });
    expect(platform.store.roles).toHaveLength(before);
  });

  it('rejects a name already used in the same entity', async () => {
    const { platform, entityA, create } = await setup();
    const before = platform.store.roles.length;

    const result = await create(entityA, 'Auditor', ['audits:access']);

    expect(result).toEqual({ ok: false, error: 'duplicate_role_name' });
    expect(platform.store.roles).toHaveLength(before);
  });

  it('accepts the same name in another entity', async () => {
    const { platform, entityA, entityB, create } = await setup();
    await create(entityA, 'Consulta', ['audits:access']);

    const result = await create(entityB, 'Consulta', ['audits:access']);

    expect(result.ok).toBe(true);
    expect(
      platform.store.roles.filter((r) => r.name === 'Consulta').map((r) => r.entityId),
    ).toEqual([entityA, entityB]);
  });
});
