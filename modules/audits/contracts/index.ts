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

export const auditStepSchema = z.enum([
  'plan',
  'checklist',
  'preliminary_report',
  'auditor_evaluation',
  'final_report',
  'improvement_plan',
]);
export const auditStepStatusSchema = z.enum(['completed', 'available', 'locked']);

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
  // Every step of the audit, in order.
  steps: z.array(z.object({ step: auditStepSchema, status: auditStepStatusSchema })).length(6),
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

const distinctCodes = z
  .array(regulationCode)
  .max(50)
  .refine((codes) => new Set(codes).size === codes.length, { error: 'codes repeat' });

export const changeAuditRegulationsRequestSchema = z
  .object({ add: distinctCodes, remove: distinctCodes })
  .refine(({ add, remove }) => !add.some((code) => remove.includes(code)), {
    error: 'a code is added and removed at once',
  });

export const auditRegulationsSchema = z.object({
  selected: z.array(
    z.object({
      code: regulationCode,
      // null: chosen, but no longer in force.
      title: z.string().nullable(),
      canRemove: z.boolean(),
    }),
  ),
  available: z.array(z.object({ code: regulationCode, title: z.string() })),
  canEdit: z.boolean(),
});

// Which design the plan comes out with; formVersion is null for the provisional one of the app.
export const auditPlanFormSchema = z.object({
  source: z.enum(['official', 'provisional']),
  formVersion: z.string().nullable(),
});

export const auditPlanOutputSchema = z.enum(['docx', 'pdf']);
export const downloadAuditPlanRequestSchema = z.object({ output: auditPlanOutputSchema });

export type AuditPlanFormDto = z.infer<typeof auditPlanFormSchema>;
export type AuditPlanOutputDto = z.infer<typeof auditPlanOutputSchema>;
export type ChangeAuditRegulationsRequestDto = z.infer<typeof changeAuditRegulationsRequestSchema>;
export type AuditRegulationsDto = z.infer<typeof auditRegulationsSchema>;
export type LeadCandidatesDto = z.infer<typeof leadCandidatesSchema>;
export type CreateAuditRequestDto = z.infer<typeof createAuditRequestSchema>;
export type AuditDto = z.infer<typeof auditSchema>;
export type AuditListDto = z.infer<typeof auditListSchema>;
