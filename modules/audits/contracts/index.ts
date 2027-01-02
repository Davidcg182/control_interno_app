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
    'audits:checklist:update',
    'audits:participant:assign',
    'audits:participant:assign_all',
    'audits:annual_plan:read',
    'audits:annual_plan:register',
    'audits:annual_plan:annul',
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
  planApproved: z.boolean(),
});

export const auditPlanLimits = {
  short: 200,
  long: 4000,
  criterion: 2000,
  criteria: 50,
  agenda: 40,
} as const;

// jsonb keeps neither the null character nor half of a surrogate pair: they would end in a 500.
const canBeKept = [
  (text: string) => !text.includes('\u0000') && text.isWellFormed(),
  { error: 'has a character that cannot be kept' },
] as const;
const planText = (max: number) =>
  z
    .string()
    .max(max)
    .refine(...canBeKept);
const shortText = planText(auditPlanLimits.short);
const longText = planText(auditPlanLimits.long);
const notFilled = z.literal('');
const day = z.union([notFilled, z.iso.date()]);
const time = z.union([notFilled, z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)]);

const planCriterionSchema = z.object({
  // null: a criterion that is not in any norm.
  regulationCode: regulationCode.nullable(),
  text: planText(auditPlanLimits.criterion),
});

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
  criteria: z.array(planCriterionSchema).max(auditPlanLimits.criteria),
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

export const planSignerSchema = z.enum(['lead_auditor', 'process_owner']);

// Who did something and when; the name is null when they are disabled.
const signed = {
  displayName: z.string().nullable(),
  at: z.iso.datetime({ offset: true }),
};

const planDocuments = z.array(
  z.object({
    ...signed,
    id: z.uuid(),
    // approved: the one the app made. signed: one uploaded afterwards.
    kind: z.enum(['approved', 'signed']),
  }),
);

export const auditPlanSchema = z.object({
  // null while nobody has written the plan.
  planId: z.uuid().nullable(),
  version: z.int().positive(),
  content: auditPlanContentSchema,
  // 0 while nobody has written the plan.
  revision,
  canEdit: z.boolean(),
  // Approves it, adds its signed document and starts a new version.
  canManage: z.boolean(),
  lastChange: z.object(signed).nullable(),
  // The paths of the boxes to fill before approving it, such as agenda.0.place.
  missing: z.array(z.string()),
  approval: z
    .object({
      ...signed,
      pendingSignatures: z.array(planSignerSchema),
      // The last one first.
      documents: planDocuments,
    })
    .nullable(),
  previousVersions: z.array(
    z.object({
      planId: z.uuid(),
      version: z.int().positive(),
      annulment: z.object({ ...signed, reason: z.string() }),
      documents: planDocuments,
    }),
  ),
});

// What the home page says of each audit: never the content of its plan.
export const auditOverviewSchema = z.object({
  // The most urgent first, and then the most recent.
  audits: z.array(
    z.object({
      id: z.uuid(),
      title: z.string(),
      // null: the actor reads the audit without taking part in it.
      role: auditParticipantRoleSchema.nullable(),
      // null: the lead is disabled.
      leadName: z.string().nullable(),
      // null: every step is completed.
      currentStep: auditStepSchema.nullable(),
      // The actor is who approves the plan and gets it signed.
      canAct: z.boolean(),
      plan: z.object({
        // to_reapprove: a new version of a plan that was approved.
        status: z.enum(['pending', 'to_reapprove', 'approved']),
        regulationsMissing: z.boolean(),
        // Without the norms, and with the agenda as one.
        missingBoxes: z.int().min(0),
        // Only while it is not approved, from five days before the date.
        start: z.object({ date: z.iso.date(), alert: z.enum(['soon', 'overdue']) }).nullable(),
        pendingSignatures: z.array(planSignerSchema),
      }),
    }),
  ),
  // There are older ones, left out.
  truncated: z.boolean(),
});

export const signatureLimits = { width: 600, height: 200, strokes: 100, points: 3000 } as const;

// Points and never a picture: the server draws them, so nobody passes an image as a signature.
const drawnSignatureSchema = z
  .array(
    z
      .array(
        z.tuple([
          z.int().min(0).max(signatureLimits.width),
          z.int().min(0).max(signatureLimits.height),
        ]),
      )
      .max(signatureLimits.points),
  )
  .max(signatureLimits.strokes)
  .refine((strokes) => strokes.reduce((n, s) => n + s.length, 0) <= signatureLimits.points, {
    error: 'has too many points',
  });

// The ones that are not drawn come later, in the signed document.
export const approveAuditPlanRequestSchema = z.object({
  revision,
  signatures: z.strictObject({
    lead_auditor: drawnSignatureSchema.optional(),
    process_owner: drawnSignatureSchema.optional(),
  }),
});

export const planReasonLimits = { min: 10, max: 500 } as const;
export const startPlanVersionRequestSchema = z.object({
  reason: z.string().trim().min(planReasonLimits.min).max(planReasonLimits.max),
});

// The annual plan of audits (FO-EM-02), as it was uploaded.
export const annualPlanContentType = 'application/pdf';
export const maxAnnualPlanBytes = 20 * 1024 * 1024;
export const firstAnnualPlanYear = 2000;
export const annualPlanReasonLimits = { min: 10, max: 500 } as const;

export const annualPlanStatusSchema = z.enum(['effective', 'superseded', 'annulled']);

export const annualAuditPlansSchema = z.object({
  // The last year first.
  years: z.array(
    z.object({
      year: z.int(),
      // The last one first. Only the effective one is annullable.
      versions: z.array(
        z.object({
          ...signed,
          id: z.uuid(),
          version: z.int().positive(),
          status: annualPlanStatusSchema,
          annullable: z.boolean(),
          annulment: z.object({ ...signed, reason: z.string() }).nullable(),
        }),
      ),
    }),
  ),
});

export const annulAnnualAuditPlanRequestSchema = z.object({
  reason: z.string().trim().min(annualPlanReasonLimits.min).max(annualPlanReasonLimits.max),
});

export const signedPlanDocumentContentType = 'application/pdf';
export const maxSignedPlanDocumentBytes = 20 * 1024 * 1024;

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
  // Who can sign in the app: the design has a box for them.
  signers: z.array(planSignerSchema),
});

export const auditFormOutputSchema = z.enum(['docx', 'pdf']);
export const downloadAuditFormRequestSchema = z.object({ output: auditFormOutputSchema });

export const checklistLimits = { question: 1000, items: 200 } as const;

// PHVA: planear, hacer, verificar, actuar.
export const checklistPhaseSchema = z.enum(['plan', 'do', 'check', 'act']);

const checklistItemContent = {
  phase: checklistPhaseSchema,
  question: z
    .string()
    .trim()
    .min(1)
    .max(checklistLimits.question)
    .refine(...canBeKept),
  // Copied from the criteria of the plan, both parts of it; null is a question on none of them.
  criterion: planCriterionSchema.nullable(),
};

export const addChecklistItemRequestSchema = z.object(checklistItemContent);
// The revision is the one read before writing: if the question changed since, nothing is saved.
export const changeChecklistItemRequestSchema = z.object({ ...checklistItemContent, revision });
// The question of the same phase it goes after; null puts it first.
export const moveChecklistItemRequestSchema = z.object({ afterItemId: z.uuid().nullable() });

// The checklist (FO-EM-04) as it is now: every change answers it whole.
export const checklistSchema = z.object({
  // locked: the plan is not approved. With questions in it, the checklist is paused.
  status: auditStepStatusSchema,
  canEdit: z.boolean(),
  // The ones a question can take: none until the plan is approved.
  criteria: z.array(planCriterionSchema),
  // By phase and in the order of each.
  items: z.array(
    z.object({
      ...checklistItemContent,
      id: z.uuid(),
      revision,
      // false: the approved plan no longer has it. null: no criterion, or no approved plan.
      criterionInPlan: z.boolean().nullable(),
      lastChange: z.object(signed),
    }),
  ),
});

export const checklistFormSchema = auditPlanFormSchema.omit({ signers: true });

export type AuditPlanContentDto = z.infer<typeof auditPlanContentSchema>;
export type PlanSignerDto = z.infer<typeof planSignerSchema>;
export type DrawnSignatureDto = z.infer<typeof drawnSignatureSchema>;
export type ApproveAuditPlanRequestDto = z.infer<typeof approveAuditPlanRequestSchema>;
export type PlanDocumentDto = z.infer<typeof planDocuments>[number];
export type AnnualAuditPlansDto = z.infer<typeof annualAuditPlansSchema>;
export type AuditPlanDto = z.infer<typeof auditPlanSchema>;
export type PlanSuggestionDto = z.infer<typeof planSuggestionSchema>;
export type PlanSuggestionsDto = z.infer<typeof planSuggestionsSchema>;
export type SaveAuditPlanRequestDto = z.input<typeof saveAuditPlanRequestSchema>;
export type AuditPlanFormDto = z.infer<typeof auditPlanFormSchema>;
export type AuditFormOutputDto = z.infer<typeof auditFormOutputSchema>;
export type PlanCriterionDto = z.infer<typeof planCriterionSchema>;
export type ChecklistPhaseDto = z.infer<typeof checklistPhaseSchema>;
export type ChecklistDto = z.infer<typeof checklistSchema>;
export type ChecklistItemDto = ChecklistDto['items'][number];
export type ChecklistItemContentDto = z.infer<typeof addChecklistItemRequestSchema>;
export type ChangeChecklistItemRequestDto = z.infer<typeof changeChecklistItemRequestSchema>;
export type ChecklistFormDto = z.infer<typeof checklistFormSchema>;
export type ChangeAuditRegulationsRequestDto = z.infer<typeof changeAuditRegulationsRequestSchema>;
export type AuditRegulationsDto = z.infer<typeof auditRegulationsSchema>;
export type LeadCandidatesDto = z.infer<typeof leadCandidatesSchema>;
export type CreateAuditRequestDto = z.infer<typeof createAuditRequestSchema>;
export type AuditOverviewDto = z.infer<typeof auditOverviewSchema>;
export type AuditDto = z.infer<typeof auditSchema>;
export type AuditListDto = z.infer<typeof auditListSchema>;
