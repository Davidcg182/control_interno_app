// Every capability the audits module checks; roles may only grant what is listed here.
export const auditsCatalog = {
  module: 'audits',
  capabilities: ['audits:access', 'audits:audit:create', 'audits:audit:read'],
} as const;
