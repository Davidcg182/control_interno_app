import { z } from 'zod';

// Every capability the audits module checks; roles may only grant what is listed here.
export const auditsCatalog = {
  module: 'audits',
  capabilities: ['audits:access', 'audits:audit:create', 'audits:audit:read'],
} as const;

// Repeats the domain's values on purpose: contracts never import the domain (see contracts.test.ts).
export const auditTypeSchema = z.enum([
  'internal_control',
  'quality',
  'occupational_health_safety',
]);
export const auditParticipantRoleSchema = z.enum(['lead_auditor', 'auditor']);

export const createAuditRequestSchema = z.object({ title: z.string().trim().min(3).max(200) });

export const auditSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  type: auditTypeSchema,
  role: auditParticipantRoleSchema,
  createdAt: z.iso.datetime({ offset: true }),
});

export const auditListSchema = z.object({ audits: z.array(auditSchema) });

export type CreateAuditRequestDto = z.infer<typeof createAuditRequestSchema>;
export type AuditDto = z.infer<typeof auditSchema>;
export type AuditListDto = z.infer<typeof auditListSchema>;
