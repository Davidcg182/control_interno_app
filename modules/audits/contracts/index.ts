import { z } from 'zod';

// Every capability the audits module checks; roles may only grant what is listed here.
export const auditsCatalog = {
  module: 'audits',
  capabilities: [
    'audits:access',
    'audits:audit:create',
    'audits:audit:read',
    'audits:audit:update',
  ],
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

// A national norm code as the regulations module writes it (LEY-87-1993, DEC-1083-2015).
const regulationCode = z.string().regex(/^[A-Z]{2,5}(-[A-Z0-9]{1,6}){1,3}$/);

export const setAuditRegulationsRequestSchema = z.object({
  codes: z
    .array(regulationCode)
    .max(50)
    .refine((codes) => new Set(codes).size === codes.length, { error: 'codes repeat' }),
});

export const auditRegulationsSchema = z.object({
  selected: z.array(regulationCode),
  available: z.array(z.object({ code: regulationCode, title: z.string() })),
});

export type SetAuditRegulationsRequestDto = z.infer<typeof setAuditRegulationsRequestSchema>;
export type AuditRegulationsDto = z.infer<typeof auditRegulationsSchema>;
export type CreateAuditRequestDto = z.infer<typeof createAuditRequestSchema>;
export type AuditDto = z.infer<typeof auditSchema>;
export type AuditListDto = z.infer<typeof auditListSchema>;
