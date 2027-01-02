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
    'platform:form_template:read',
    'platform:form_template:register',
    'platform:form_template:annul',
  ],
};

export const auditsCatalog = {
  module: 'audits',
  capabilities: [
    'audits:access',
    'audits:audit:create',
    'audits:audit:read',
    'audits:audit:update',
    'audits:audit:update_all',
    'audits:audit:read_all',
    'audits:checklist:update',
    'audits:participant:assign',
    'audits:participant:assign_all',
    'audits:annual_plan:read',
    'audits:annual_plan:register',
    'audits:annual_plan:annul',
  ],
};

const operatorCapabilities = [
  'operator:access',
  'operator:entity:read',
  'operator:entity:invite',
  'operator:head:invite',
  'operator:entity:deactivate',
];

export const operatorCatalog = {
  module: 'operator',
  capabilities: operatorCapabilities,
  operatorOnly: operatorCapabilities,
};

const headRegulationsCapabilities = [
  'regulations:access',
  'regulations:request:create',
  'regulations:request:read',
  'regulations:document:read',
  'regulations:document:register',
  'regulations:document:retire',
  'regulations:document:annul',
];

const operatorRegulationsCapabilities = [
  'regulations:source:read',
  'regulations:source:create',
  'regulations:source:retire',
  'regulations:source:reactivate',
  'regulations:version:ingest',
  'regulations:version:approve',
  'regulations:version:dismiss',
  'regulations:request:resolve',
];

export const regulationsCatalog = {
  module: 'regulations',
  capabilities: [...headRegulationsCapabilities, ...operatorRegulationsCapabilities],
  operatorOnly: operatorRegulationsCapabilities,
};

export const testCatalogs: readonly ModuleCatalog[] = [
  platformCatalog,
  auditsCatalog,
  operatorCatalog,
  regulationsCatalog,
];

const assistantCapabilities = ['audits:access', 'audits:audit:read', 'audits:checklist:update'];

export const assistantTemplate: RoleTemplate = {
  name: 'Auxiliar',
  capabilities: assistantCapabilities,
};

export const auditorTemplate: RoleTemplate = {
  name: 'Auditor',
  capabilities: [...assistantCapabilities, 'audits:audit:update', 'audits:participant:assign'],
};

export const headTemplate: RoleTemplate = {
  name: 'Jefe de Control',
  capabilities: [
    ...auditsCatalog.capabilities,
    ...platformCatalog.capabilities,
    ...headRegulationsCapabilities,
  ],
};

export const testRoleTemplates = [headTemplate, auditorTemplate, assistantTemplate];

export const operatorTemplate: RoleTemplate = {
  name: 'Operador',
  capabilities: [...operatorCapabilities, 'regulations:access', ...operatorRegulationsCapabilities],
};
