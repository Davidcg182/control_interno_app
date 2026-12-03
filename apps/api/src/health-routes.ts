import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';

// Liveness only: it must not touch the database, or every probe would wake Neon.
export const healthRoutes: FastifyPluginAsyncZod = (app) => {
  app.get(
    '/health',
    { schema: { response: { 200: z.object({ status: z.literal('ok') }) } } },
    () => ({ status: 'ok' as const }),
  );
  return Promise.resolve();
};
