import { auditsCatalog } from '@app/audits/contracts';
import { operatorCatalog, platformCatalog } from '@app/platform/contracts';
import { provisionEntity } from '@app/platform/application';
import { createInMemoryPlatform } from '@app/platform/application/testing';
import { regulationsCatalog } from '@app/regulations/contracts';
import { describe, expect, it } from 'vitest';
import { defaultRoles, moduleCatalogs, operatorRole } from './composition-root.ts';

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

  it('gives the head of control every capability that is not reserved to the operator (CA1)', () => {
    expect([...capabilitiesOf('Jefe de Control')].sort()).toEqual(
      [
        ...platformCatalog.capabilities,
        ...auditsCatalog.capabilities,
        'regulations:access',
        'regulations:request:create',
        'regulations:request:read',
        'regulations:document:read',
        'regulations:document:register',
        'regulations:document:retire',
        'regulations:document:annul',
      ].sort(),
    );
    expect(capabilitiesOf('Auditor').filter((c) => c.startsWith('regulations:'))).toEqual([]);
  });

  it('gives the forms and the documents of the entity only to its head of control (F0-21 CA1)', () => {
    const capabilities = [
      'platform:form_template:read',
      'platform:form_template:register',
      'platform:form_template:annul',
      'regulations:document:read',
      'regulations:document:register',
      'regulations:document:retire',
      'regulations:document:annul',
    ];

    expect(capabilitiesOf('Jefe de Control')).toEqual(expect.arrayContaining(capabilities));
    for (const others of [
      capabilitiesOf('Auditor'),
      capabilitiesOf('Auxiliar'),
      operatorRole.capabilities,
    ]) {
      expect(others.filter((c) => capabilities.includes(c))).toEqual([]);
    }
  });

  it('lets only the head of control create audits (F1-01)', () => {
    expect(capabilitiesOf('Jefe de Control')).toContain('audits:audit:create');
    for (const name of ['Auditor', 'Auxiliar']) {
      expect(capabilitiesOf(name)).not.toContain('audits:audit:create');
    }
  });

  it('lets only the head of control edit audits they take no part in', () => {
    expect(capabilitiesOf('Jefe de Control')).toContain('audits:audit:update_all');
    for (const name of ['Auditor', 'Auxiliar']) {
      expect(capabilitiesOf(name)).not.toContain('audits:audit:update_all');
    }
  });

  it('gives the annual plan only to the head of control (F1-04 CA6)', () => {
    const capabilities = [
      'audits:annual_plan:read',
      'audits:annual_plan:register',
      'audits:annual_plan:annul',
    ];

    expect(capabilitiesOf('Jefe de Control')).toEqual(expect.arrayContaining(capabilities));
    for (const others of [
      capabilitiesOf('Auditor'),
      capabilitiesOf('Auxiliar'),
      operatorRole.capabilities,
    ]) {
      expect(others.filter((c) => capabilities.includes(c))).toEqual([]);
    }
  });

  it('lets an assistant only read, and write the checklist (F2-01)', () => {
    expect(capabilitiesOf('Auxiliar')).toEqual([
      'audits:access',
      'audits:audit:read',
      'audits:checklist:update',
    ]);
  });

  it('keeps the operator capabilities out of every entity role, and gives the operator only those and the access (CA2)', () => {
    const granted = defaultRoles.flatMap((role) => role.capabilities);

    const reserved = [...operatorCatalog.operatorOnly, ...regulationsCatalog.operatorOnly];

    expect(granted.filter((c) => (reserved as string[]).includes(c))).toEqual([]);
    expect([...operatorRole.capabilities].sort()).toEqual(
      ['regulations:access', ...reserved].sort(),
    );
    expect(regulationsCatalog.operatorOnly).toEqual(
      expect.arrayContaining(['regulations:source:reactivate', 'regulations:request:resolve']),
    );
  });
});
