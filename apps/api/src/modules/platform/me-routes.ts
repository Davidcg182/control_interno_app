import { actorSchema } from '@app/platform/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { actorOf } from '../../plugins/session.ts';

export const meRoutes: FastifyPluginAsyncZod = (app) => {
  app.get(
    '/api/me',
    { preHandler: app.requireActor, schema: { response: { 200: actorSchema } } },
    (request) => {
      const actor = actorOf(request);
      return { ...actor, capabilities: [...actor.capabilities], modules: [...actor.modules] };
    },
  );
  return Promise.resolve();
};
