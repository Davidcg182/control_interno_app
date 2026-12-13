import type { RoleTemplate } from '../provision-entity.ts';

// Mirrors the shape of a module's contracts catalog; platform may not import the real one.
export const auditsCatalog = {
  module: 'audits',
  capabilities: [
    'audits:access',
    'audits:audit:create',
    'audits:audit:read',
    'audits:audit:update',
  ],
};

export const testCatalogs = [auditsCatalog];

export const auditorTemplate: RoleTemplate = {
  name: 'Auditor',
  capabilities: auditsCatalog.capabilities,
};
