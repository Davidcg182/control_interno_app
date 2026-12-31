import { z } from 'zod';

// Every capability the audits module checks; roles may only grant what is listed here.
export const auditsCatalog = {
  module: 'audits',
  capabilities: [
    'audits:access',
    'audits:audit:create',
    'audits:audit:read',
    'audits:audit:update',
    'audits:audit:update_all',
    'audits:audit:read_all',
    'audits:participant:assign',
    'audits:participant:assign_all',
  ],
} as const;

// Repeats the domain's values on purpose: contracts never import the domain (see contracts.test.ts).
export const auditTypeSchema = z.enum([
  'internal_control',
  'quality',
  'occupational_health_safety',
]);
export const auditParticipantRoleSchema = z.enum(['lead_auditor', 'auditor', 'assistant']);

export const createAuditRequestSchema = z.object({
  title: z.string().trim().min(3).max(200),
  leadUserId: z.uuid(),
});

export const assignAuditLeadRequestSchema = z.object({ userId: z.uuid() });

export const leadCandidatesSchema = z.object({
  candidates: z.array(z.object({ userId: z.uuid(), displayName: z.string() })),
});

export const auditSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  type: auditTypeSchema,
  // null: the actor reads the audit without taking part in it.
  role: auditParticipantRoleSchema.nullable(),
  createdAt: z.iso.datetime({ offset: true }),
  canManageParticipants: z.boolean(),
  canAssignLead: z.boolean(),
});

export const auditParticipantsSchema = z.object({
  participants: z.array(
    z.object({
      userId: z.uuid(),
      // null for a disabled participant.
      displayName: z.string().nullable(),
      role: auditParticipantRoleSchema,
    }),
  ),
  canManage: z.boolean(),
  candidates: z.array(
    z.object({ userId: z.uuid(), displayName: z.string(), canEdit: z.boolean() }),
  ),
});

export type AuditParticipantsDto = z.infer<typeof auditParticipantsSchema>;

export const auditListSchema = z.object({ audits: z.array(auditSchema) });

// A national source code as the regulations module writes it (LEY-87-1993, GUIA-AUD-DAFP).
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
export type LeadCandidatesDto = z.infer<typeof leadCandidatesSchema>;
export type CreateAuditRequestDto = z.infer<typeof createAuditRequestSchema>;
export type AuditDto = z.infer<typeof auditSchema>;
export type AuditListDto = z.infer<typeof auditListSchema>;
