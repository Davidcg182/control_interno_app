import { auditsCatalog } from '@app/audits/contracts';
import { platformCatalog } from '@app/platform/contracts';
import { provisionEntity } from '@app/platform/application';
import { createInMemoryPlatform } from '@app/platform/application/testing';
import { describe, expect, it } from 'vitest';
import { defaultRoles, moduleCatalogs } from './composition-root.ts';

const capabilitiesOf = (name: string) =>
  defaultRoles.find((role) => role.name === name)?.capabilities ?? [];

describe('default roles', () => {
  it('are the three seeded roles, each valid against the published catalogs', async () => {
    const platform = createInMemoryPlatform();

    const provisioned = await provisionEntity(
      { entities: platform.entities, catalogs: moduleCatalogs, defaultRoles },
      { name: 'Alcaldía' },
    );

    expect(provisioned.ok).toBe(true);
    expect(platform.store.roles.map((role) => role.name)).toEqual([
      'Jefe de Control',
      'Auditor',
      'Auxiliar',
    ]);
  });

  it.each([
    ['Auditor', 'Auxiliar'],
    ['Jefe de Control', 'Auditor'],
  ])('gives %s everything %s has, and more', (higher, lower) => {
    const above = capabilitiesOf(higher);

    expect(above).toEqual(expect.arrayContaining([...capabilitiesOf(lower)]));
    expect(above.length).toBeGreaterThan(capabilitiesOf(lower).length);
  });

  it('gives the head of control every capability of every catalog', () => {
    expect([...capabilitiesOf('Jefe de Control')].sort()).toEqual(
      [...platformCatalog.capabilities, ...auditsCatalog.capabilities].sort(),
    );
  });

  it('lets an assistant only read', () => {
    expect(capabilitiesOf('Auxiliar')).toEqual(['audits:access', 'audits:audit:read']);
  });
});
