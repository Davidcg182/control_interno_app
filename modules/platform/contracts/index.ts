import { z } from 'zod';

// The one place the product is named: the web and the emails read it from here.
export const productName = 'Control Interno';

// Every capability the platform itself checks; roles may only grant what is listed here.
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
} as const;

// Apart from platformCatalog: these only count in the operators' internal entity.
const operatorCapabilities = [
  'operator:access',
  'operator:entity:read',
  'operator:entity:invite',
  'operator:head:invite',
  'operator:entity:deactivate',
] as const;

export const operatorCatalog = {
  module: 'operator',
  capabilities: operatorCapabilities,
  operatorOnly: operatorCapabilities,
} as const;

export const actorSchema = z.object({
  userId: z.uuid(),
  entityId: z.uuid(),
  displayName: z.string(),
  capabilities: z.array(z.string()),
  modules: z.array(z.string()),
});

export type ActorDto = z.infer<typeof actorSchema>;

export const logoutResponseSchema = z.object({ logoutUrl: z.url() });

export type LogoutResponseDto = z.infer<typeof logoutResponseSchema>;

// Sent by the web on every create request; the API rejects a create without it.
export const idempotencyKeyHeader = 'idempotency-key';

// Repeats the domain's values on purpose: contracts never import the domain (see contracts.test.ts).
export const formFieldKindSchema = z.enum(['text', 'condition', 'list', 'photos']);

export type FormFieldKindDto = z.infer<typeof formFieldKindSchema>;

export const formDesignContentType =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const maxFormDesignBytes = 10 * 1024 * 1024;

const formCode = z.string().min(1).max(20);
const formVersion = z.string().min(1).max(10);
const fileName = z.string().trim().min(1).max(255);

// Tag paths separated by commas. Empty means no optional section; absent, that nobody has chosen
// yet, so the answer proposes what the previous version had.
const optionalSections = z
  .string()
  .max(5000)
  .transform((text) => (text === '' ? [] : text.split(',')))
  .pipe(z.array(z.string().min(1).max(200)).max(50))
  .optional();

export const inspectFormDesignQuerySchema = z.object({
  code: formCode,
  fileName,
  optionalSections,
});

export interface InspectedFieldDto {
  name: string;
  kind: FormFieldKindDto;
  path: string;
  // The design does not say whether this section repeats or is optional.
  choosable: boolean;
  fields?: readonly InspectedFieldDto[] | undefined;
}

const inspectedFieldSchema: z.ZodType<InspectedFieldDto> = z.object({
  name: z.string(),
  kind: formFieldKindSchema,
  path: z.string(),
  choosable: z.boolean(),
  get fields() {
    return z.array(inspectedFieldSchema).readonly().optional();
  },
});

const fieldPaths = z.array(z.string()).readonly();

export const inspectedFormDesignSchema = z.object({
  fields: z.array(inspectedFieldSchema).readonly(),
  // Against the last live version; null when the form is new.
  comparison: z
    .object({
      formVersion: z.string(),
      added: fieldPaths,
      removed: fieldPaths,
      changed: z
        .array(z.object({ path: z.string(), from: formFieldKindSchema, to: formFieldKindSchema }))
        .readonly(),
    })
    .nullable(),
  // Against the fields the app fills; null when it does not fill this form.
  knownFields: z
    .object({
      unknown: fieldPaths,
      mismatched: z
        .array(
          z.object({ path: z.string(), expected: formFieldKindSchema, found: formFieldKindSchema }),
        )
        .readonly(),
      missing: fieldPaths,
    })
    .nullable(),
});

export type InspectedFormDesignDto = z.infer<typeof inspectedFormDesignSchema>;

// The issues of an invalid_template problem; id is the docxtemplater one, only in syntax.
export const formDesignIssueSchema = z.object({
  type: z.enum([
    'syntax',
    'no_tags',
    'invalid_field_name',
    'kind_conflict',
    'too_deep',
    'too_many_fields',
    'unknown_field',
    'wrong_kind',
  ]),
  id: z.string().optional(),
  path: z.string().optional(),
});

export type FormDesignIssueDto = z.infer<typeof formDesignIssueSchema>;

export const registerFormVersionQuerySchema = z.object({
  code: formCode,
  formVersion,
  title: z.string().trim().min(3).max(200),
  effectiveFrom: z.iso.date(),
  fileName,
  optionalSections,
});

export const registeredFormVersionSchema = z.object({
  versionId: z.uuid(),
  code: z.string(),
  formVersion: z.string(),
  effectiveFrom: z.iso.date(),
});

export type RegisteredFormVersionDto = z.infer<typeof registeredFormVersionSchema>;

export const annulFormVersionRequestSchema = z.object({ note: z.string().trim().min(1).max(500) });

export const annulledFormVersionSchema = z.object({ versionId: z.uuid(), code: z.string() });

// Repeats the values of listFormTemplates on purpose (see contracts.test.ts).
export const formVersionStatusSchema = z.enum(['effective', 'scheduled', 'superseded', 'annulled']);

export const formVersionSchema = z.object({
  versionId: z.uuid(),
  formVersion: z.string(),
  title: z.string(),
  effectiveFrom: z.iso.date(),
  status: formVersionStatusSchema,
  annullable: z.boolean(),
  // Null in what the technical team registered by command.
  sourceFile: z.string().nullable(),
  registeredBy: z.string().nullable(),
  annulment: z.object({ annulledBy: z.string(), note: z.string() }).nullable(),
});

export type FormVersionDto = z.infer<typeof formVersionSchema>;

export const formTemplateListSchema = z.object({
  formTemplates: z.array(
    z.object({
      code: z.string(),
      title: z.string(),
      // The newest effective date first.
      versions: z.array(formVersionSchema),
    }),
  ),
  // The forms the app fills, each with a base design to download.
  baseForms: z.array(z.object({ code: z.string(), title: z.string() })),
});

export type FormTemplateListDto = z.infer<typeof formTemplateListSchema>;

export const reminderSubjectTypeSchema = z.enum(['audit']);

export const reminderSubjectParamsSchema = z.object({
  subjectType: reminderSubjectTypeSchema,
  subjectId: z.uuid(),
});

export const earlyNoticeDaysSchema = z.union([z.literal(1), z.literal(2)]);

export const scheduleReminderRequestSchema = z.object({
  dueOn: z.iso.date(),
  earlyNoticeDays: earlyNoticeDaysSchema.default(1),
});

export type ScheduleReminderRequestDto = z.input<typeof scheduleReminderRequestSchema>;

export const reminderSchema = z.object({
  subjectType: reminderSubjectTypeSchema,
  subjectId: z.uuid(),
  subjectLabel: z.string(),
  dueOn: z.iso.date(),
  earlyNoticeDays: earlyNoticeDaysSchema,
});

export type ReminderDto = z.infer<typeof reminderSchema>;

export const reminderNoticeSchema = reminderSchema.extend({
  notice: z.enum(['upcoming', 'due_today', 'overdue']),
});

export type ReminderNoticeDto = z.infer<typeof reminderNoticeSchema>;

export const reminderNoticeListSchema = z.object({ notices: z.array(reminderNoticeSchema) });

// Repeats the domain's values on purpose: contracts never import the domain (see contracts.test.ts).
export const userStatusSchema = z.enum(['invited', 'active', 'disabled']);

// Repeats the domain's values on purpose: contracts never import the domain (see contracts.test.ts).
export const emailStatusSchema = z.enum(['pending', 'sent', 'failed', 'expired']);

export type EmailStatusDto = z.infer<typeof emailStatusSchema>;

export const teamSchema = z.object({
  members: z.array(
    z.object({
      userId: z.uuid(),
      displayName: z.string(),
      email: z.string().nullable(),
      status: userStatusSchema,
      invitationExpiresAt: z.iso.datetime({ offset: true }).nullable(),
      expired: z.boolean(),
      roleId: z.uuid().nullable(),
      manageable: z.boolean(),
      // Of the latest invitation email; null for members and for invitations never emailed.
      emailStatus: emailStatusSchema.nullable(),
    }),
  ),
  roles: z.array(z.object({ id: z.uuid(), name: z.string(), assignable: z.boolean() })),
});

export type TeamDto = z.infer<typeof teamSchema>;

const personNameSchema = z.string().trim().min(1).max(200);
const invitedEmailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

export const inviteMemberRequestSchema = z.object({
  name: personNameSchema,
  email: invitedEmailSchema,
  roleId: z.uuid(),
});

export type InviteMemberRequestDto = z.input<typeof inviteMemberRequestSchema>;

export const invitedMemberSchema = z.object({ userId: z.uuid(), emailStatus: emailStatusSchema });

export const changeMemberRoleRequestSchema = z.object({ roleId: z.uuid() });

export const setMemberStatusRequestSchema = z.object({ status: z.enum(['active', 'disabled']) });

// 'failed': the change is done here, but the account at the identity provider did not follow it.
export const memberStatusChangeSchema = z.object({ account: z.enum(['synced', 'failed']) });

// Repeats the domain's values on purpose: contracts never import the domain (see contracts.test.ts).
export const entityStatusSchema = z.enum(['active', 'deactivated']);

export const entityListSchema = z.object({
  entities: z.array(
    z.object({
      entityId: z.uuid(),
      name: z.string(),
      createdAt: z.iso.datetime({ offset: true }),
      status: entityStatusSchema,
      // Null while the entity is active.
      deactivation: z
        .object({ at: z.iso.datetime({ offset: true }), note: z.string().nullable() })
        .nullable(),
      heads: z.array(
        z.object({
          userId: z.uuid(),
          displayName: z.string(),
          email: z.string().nullable(),
          status: userStatusSchema,
          invitationExpiresAt: z.iso.datetime({ offset: true }).nullable(),
          expired: z.boolean(),
          emailStatus: emailStatusSchema.nullable(),
        }),
      ),
    }),
  ),
});

export type EntityListDto = z.infer<typeof entityListSchema>;

export const setEntityStatusRequestSchema = z.object({
  status: entityStatusSchema,
  // An empty one counts as none.
  note: z.string().trim().max(500).optional(),
});

export type SetEntityStatusRequestDto = z.input<typeof setEntityStatusRequestSchema>;

// 'failed': the change is done here, but some account at the identity provider did not follow it.
export const entityStatusChangeSchema = z.object({ accounts: z.enum(['synced', 'failed']) });

export const inviteHeadRequestSchema = z.object({
  name: personNameSchema,
  email: invitedEmailSchema,
});

export type InviteHeadRequestDto = z.input<typeof inviteHeadRequestSchema>;

export const inviteEntityRequestSchema = inviteHeadRequestSchema.extend({
  entityName: z.string().trim().min(1).max(200),
});

export type InviteEntityRequestDto = z.input<typeof inviteEntityRequestSchema>;

export const invitedEntitySchema = invitedMemberSchema.extend({ entityId: z.uuid() });
