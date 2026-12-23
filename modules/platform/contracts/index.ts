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
  ],
} as const;

// Apart from platformCatalog: these only count in the operators' internal entity.
const operatorCapabilities = [
  'operator:access',
  'operator:entity:read',
  'operator:entity:invite',
  'operator:head:invite',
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

export interface FormFieldInputDto {
  name: string;
  kind: z.infer<typeof formFieldKindSchema>;
  label?: string | undefined;
  fields?: FormFieldInputDto[] | undefined;
}

// Shape only; the domain (FormSchema.create) checks names, nesting and limits.
const formFieldInputSchema: z.ZodType<FormFieldInputDto> = z.strictObject({
  name: z.string(),
  kind: formFieldKindSchema,
  label: z.string().trim().min(1).max(200).optional(),
  get fields() {
    return z.array(formFieldInputSchema).optional();
  },
});

export const formSchemaInputSchema = z.strictObject({ fields: z.array(formFieldInputSchema) });

export type FormSchemaInputDto = z.infer<typeof formSchemaInputSchema>;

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

export const entityListSchema = z.object({
  entities: z.array(
    z.object({
      entityId: z.uuid(),
      name: z.string(),
      createdAt: z.iso.datetime({ offset: true }),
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
