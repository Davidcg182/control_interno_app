import { z } from 'zod';

export const actorSchema = z.object({
  userId: z.uuid(),
  entityId: z.uuid(),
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
