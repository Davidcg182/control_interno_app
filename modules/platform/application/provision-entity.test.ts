import { describe, expect, it } from 'vitest';
import { provisionEntity } from './provision-entity.ts';
import { auditorTemplate, testCatalogs } from './testing/catalogs.ts';
import { createInMemoryPlatform } from './testing/in-memory-platform.ts';

describe('provisionEntity', () => {
  it('creates the entity with an Auditor role holding exactly the audits catalog', async () => {
    const platform = createInMemoryPlatform();

    const result = await provisionEntity(
      { entities: platform.entities, catalogs: testCatalogs, defaultRoles: [auditorTemplate] },
      { name: '  Alcaldía de Prueba ' },
    );

    if (!result.ok) throw new Error(result.error);
    expect(platform.store.entities.map((e) => [e.id, e.name])).toEqual([
      [result.value.entityId, 'Alcaldía de Prueba'],
    ]);
    expect(
      platform.store.roles.map((r) => ({
        entityId: r.entityId,
        name: r.name,
        capabilities: r.capabilities.map(String).sort(),
      })),
    ).toEqual([
      {
        entityId: result.value.entityId,
        name: 'Auditor',
        capabilities: [
          'audits:access',
          'audits:audit:create',
          'audits:audit:read',
          'audits:audit:update',
        ],
      },
    ]);
  });

  it('keeps a given entity id, so a seed can provision the same entity on every run', async () => {
    const platform = createInMemoryPlatform();
    const entityId = '0190f3c1-0000-7000-8000-000000000001';

    const result = await provisionEntity(
      { entities: platform.entities, catalogs: testCatalogs, defaultRoles: [auditorTemplate] },
      { name: 'Desarrollo', entityId },
    );

    expect(result).toEqual({ ok: true, value: { entityId } });
  });

  it('rejects an empty name and saves nothing', async () => {
    const platform = createInMemoryPlatform();

    const result = await provisionEntity(
      { entities: platform.entities, catalogs: testCatalogs, defaultRoles: [auditorTemplate] },
      { name: '   ' },
    );

    expect(result).toEqual({ ok: false, error: 'empty_name' });
    expect(platform.store.entities).toEqual([]);
    expect(platform.store.roles).toEqual([]);
  });
});
