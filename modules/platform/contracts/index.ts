import { z } from 'zod';

export const actorSchema = z.object({
  userId: z.uuid(),
  entityId: z.uuid(),
  capabilities: z.array(z.string()),
  modules: z.array(z.string()),
});

export type ActorDto = z.infer<typeof actorSchema>;
