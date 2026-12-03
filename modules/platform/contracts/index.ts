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
