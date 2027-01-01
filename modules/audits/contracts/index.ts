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
      // The criteria of the plan that refer to it, from 1: while there is any, nobody removes it.
      usedInCriteria: z.array(z.int().positive()),
    }),
  ),
  available: z.array(z.object({ code: regulationCode, title: z.string() })),
  canEdit: z.boolean(),
});

export const auditPlanLimits = {
  short: 200,
  long: 4000,
  criterion: 2000,
  criteria: 50,
  agenda: 40,
} as const;

// jsonb keeps neither the null character nor half of a surrogate pair: they would end in a 500.
const planText = (max: number) =>
  z
    .string()
    .max(max)
    .refine((text) => !text.includes('\u0000') && text.isWellFormed(), {
      error: 'has a character that cannot be kept',
    });
const shortText = planText(auditPlanLimits.short);
const longText = planText(auditPlanLimits.long);
const notFilled = z.literal('');
const day = z.union([notFilled, z.iso.date()]);
const time = z.union([notFilled, z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)]);

// What people write in the plan. Every field is always there; '' is one nobody filled.
export const auditPlanContentSchema = z.object({
  startDate: day,
  endDate: day,
  auditNumber: shortText,
  objective: longText,
  auditedArea: shortText,
  auditedProcess: shortText,
  processOwner: shortText,
  otherNotified: longText,
  scope: longText,
  resources: longText,
  risksAndOpportunities: longText,
  // null: a criterion that is not in any norm.
  criteria: z
    .array(
      z.object({
        regulationCode: regulationCode.nullable(),
        text: planText(auditPlanLimits.criterion),
      }),
    )
    .max(auditPlanLimits.criteria),
  otherReferenceDocuments: longText,
  methodology: longText,
  openingDate: day,
  openingTime: time,
  openingPlace: shortText,
  closingDate: day,
  closingTime: time,
  closingPlace: shortText,
  agenda: z
    .array(
      z.object({
        activity: shortText,
        auditee: shortText,
        auditor: shortText,
        date: day,
        startTime: time,
        endTime: time,
        place: shortText,
      }),
    )
    .max(auditPlanLimits.agenda),
  observations: longText,
});

const revision = z
  .int()
  .min(0)
  .max(2 ** 31 - 1);

export const auditPlanSchema = z.object({
  content: auditPlanContentSchema,
  // 0 while nobody has written the plan.
  revision,
  canEdit: z.boolean(),
  lastChange: z
    .object({
      // null: who made it is disabled.
      displayName: z.string().nullable(),
      at: z.iso.datetime({ offset: true }),
    })
    .nullable(),
});

// The revision is the one read before writing: if the plan changed since, nothing is saved.
export const saveAuditPlanRequestSchema = z.object({
  revision,
  content: auditPlanContentSchema,
  // The suggestions taken into the content. Whether they were edited is told from the content.
  acceptedSuggestionIds: z.array(z.uuid()).max(100).default([]),
});

const suggestion = { id: z.uuid(), text: z.string() };

// What the assistant proposes for the plan and nobody has decided yet.
export const planSuggestionSchema = z.discriminatedUnion('field', [
  z.object({ ...suggestion, field: z.literal('resources') }),
  z.object({ ...suggestion, field: z.literal('risksAndOpportunities') }),
  z.object({
    ...suggestion,
    field: z.literal('criteria'),
    regulationCode: z.string(),
    // Both are literal text of the norm; leadIn opens the list the quote is an item of.
    citation: z.object({ label: z.string(), quote: z.string(), leadIn: z.string().optional() }),
  }),
]);

// useBackup follows a 503 assistant_backup_available.
export const suggestAuditPlanRequestSchema = z.object({ useBackup: z.boolean().default(false) });

export const planSuggestionsSchema = z.object({
  suggestions: z.array(planSuggestionSchema),
  // The norms of the audit without an applicable article.
  uncoveredCodes: z.array(z.string()),
  // How many were left out because they could not be traced to a source.
  discarded: z.int().min(0),
});

// Which design the plan comes out with; formVersion is null for the provisional one of the app.
export const auditPlanFormSchema = z.object({
  source: z.enum(['official', 'provisional']),
  formVersion: z.string().nullable(),
});

export const auditPlanOutputSchema = z.enum(['docx', 'pdf']);
export const downloadAuditPlanRequestSchema = z.object({ output: auditPlanOutputSchema });

export type AuditPlanContentDto = z.infer<typeof auditPlanContentSchema>;
export type AuditPlanDto = z.infer<typeof auditPlanSchema>;
export type PlanSuggestionDto = z.infer<typeof planSuggestionSchema>;
export type PlanSuggestionsDto = z.infer<typeof planSuggestionsSchema>;
export type SaveAuditPlanRequestDto = z.input<typeof saveAuditPlanRequestSchema>;
export type AuditPlanFormDto = z.infer<typeof auditPlanFormSchema>;
export type AuditPlanOutputDto = z.infer<typeof auditPlanOutputSchema>;
export type ChangeAuditRegulationsRequestDto = z.infer<typeof changeAuditRegulationsRequestSchema>;
export type AuditRegulationsDto = z.infer<typeof auditRegulationsSchema>;
export type LeadCandidatesDto = z.infer<typeof leadCandidatesSchema>;
export type CreateAuditRequestDto = z.infer<typeof createAuditRequestSchema>;
export type AuditDto = z.infer<typeof auditSchema>;
export type AuditListDto = z.infer<typeof auditListSchema>;
