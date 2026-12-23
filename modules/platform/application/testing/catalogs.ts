import type { ModuleCatalog } from '../../domain/module-catalog.ts';
import type { RoleTemplate } from '../provision-entity.ts';

// Mirror the shape of the contracts catalogs; platform's application may not import them.
export const platformCatalog = {
  module: 'platform',
  capabilities: [
    'platform:access',
    'platform:user:read',
    'platform:user:invite',
    'platform:user:disable',
    'platform:role:assign',
  ],
};

export const auditsCatalog = {
  module: 'audits',
  capabilities: [
    'audits:access',
    'audits:audit:create',
    'audits:audit:read',
    'audits:audit:update',
    'audits:audit:read_all',
    'audits:participant:assign',
    'audits:participant:assign_all',
  ],
};

const operatorCapabilities = [
  'operator:access',
  'operator:entity:read',
  'operator:entity:invite',
  'operator:head:invite',
];

export const operatorCatalog = {
  module: 'operator',
  capabilities: operatorCapabilities,
  operatorOnly: operatorCapabilities,
};

const regulationsCapabilities = [
  'regulations:access',
  'regulations:source:read',
  'regulations:source:create',
  'regulations:source:retire',
  'regulations:version:ingest',
  'regulations:version:approve',
  'regulations:version:dismiss',
];

export const regulationsCatalog = {
  module: 'regulations',
  capabilities: regulationsCapabilities,
  operatorOnly: regulationsCapabilities,
};

export const testCatalogs: readonly ModuleCatalog[] = [
  platformCatalog,
  auditsCatalog,
  operatorCatalog,
  regulationsCatalog,
];

const assistantCapabilities = ['audits:access', 'audits:audit:read'];

export const assistantTemplate: RoleTemplate = {
  name: 'Auxiliar',
  capabilities: assistantCapabilities,
};

export const auditorTemplate: RoleTemplate = {
  name: 'Auditor',
  capabilities: [
    ...assistantCapabilities,
    'audits:audit:create',
    'audits:audit:update',
    'audits:participant:assign',
  ],
};

export const headTemplate: RoleTemplate = {
  name: 'Jefe de Control',
  capabilities: [...auditsCatalog.capabilities, ...platformCatalog.capabilities],
};

export const testRoleTemplates = [headTemplate, auditorTemplate, assistantTemplate];

export const operatorTemplate: RoleTemplate = {
  name: 'Operador',
  capabilities: [...operatorCapabilities, ...regulationsCapabilities],
};
