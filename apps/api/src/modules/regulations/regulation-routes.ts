import type {
  cancelRegulationRequest,
  createRegulationRequest,
  listRegulationRequests,
  listRegulationsInForce,
} from '@app/regulations/application';
import {
  closedRegulationRequestSchema,
  createdRegulationRequestSchema,
  createRegulationRequestSchema,
  entityRegulationRequestsSchema,
  regulationsInForceSchema,
} from '@app/regulations/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  type ClaimIdempotencyKey,
  claimResourceId,
  idempotencyHeaders,
  type UseCase,
} from '../../idempotent-requests.ts';
import { ProblemError } from '../../plugins/problem-details.ts';
import { actorOf } from '../../plugins/session.ts';

export interface RegulationRouteUseCases {
  claimIdempotencyKey: ClaimIdempotencyKey;
  listRegulationsInForce: UseCase<typeof listRegulationsInForce>;
  listRegulationRequests: UseCase<typeof listRegulationRequests>;
  createRegulationRequest: UseCase<typeof createRegulationRequest>;
  cancelRegulationRequest: UseCase<typeof cancelRegulationRequest>;
}

const problems = {
  forbidden: [403, 'forbidden', 'You are not allowed to do this'],
  request_not_found: [404, 'not_found', 'No such request'],
  invalid_norm: [400, 'validation_failed', 'The name of the norm is not valid'],
  invalid_article_prefix: [400, 'validation_failed', 'An article is not valid'],
  invalid_reason: [400, 'validation_failed', 'The reason is not valid'],
  invalid_response: [400, 'validation_failed', 'The response is not valid'],
  regulation_not_in_force: [409, 'regulation_not_in_force', 'The norm is not in force'],
  request_closed: [409, 'request_closed', 'The request is already closed'],
} as const;

const problemOf = (error: keyof typeof problems) => {
  const [status, code, detail] = problems[error];
  return new ProblemError(status, code, detail);
};

const root = '/api/regulations';

// What the head of control of an entity sees and asks: the corpus itself belongs to the operator.
export const regulationRoutes: FastifyPluginAsyncZod<{ regulations: RegulationRouteUseCases }> = (
  app,
  { regulations },
) => {
  app.get(
    root,
    {
      preValidation: app.requireCapability('regulations:access'),
      schema: { response: { 200: regulationsInForceSchema } },
    },
    async (request) => {
      const listed = await regulations.listRegulationsInForce({ actor: actorOf(request) });
      if (!listed.ok) throw problemOf(listed.error);
      return { regulations: listed.value };
    },
  );

  app.get(
    `${root}/requests`,
    {
      preValidation: app.requireCapability('regulations:request:read'),
      schema: { response: { 200: entityRegulationRequestsSchema } },
    },
    async (request) => {
      const listed = await regulations.listRegulationRequests({ actor: actorOf(request) });
      if (!listed.ok) throw problemOf(listed.error);
      return { requests: listed.value };
    },
  );

  app.post(
    `${root}/requests`,
    {
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      preValidation: app.requireCapability('regulations:request:create'),
      schema: {
        headers: idempotencyHeaders,
        body: createRegulationRequestSchema,
        response: { 201: createdRegulationRequestSchema },
      },
    },
    async (request, reply) => {
      const { reason, ...requested } = request.body;
      const created = await regulations.createRegulationRequest({
        actor: actorOf(request),
        requestId: await claimResourceId(
          regulations.claimIdempotencyKey,
          request,
          'regulations:request:create',
          request.body,
        ),
        requested,
        reason,
        correlationId: request.id,
      });
      if (!created.ok) throw problemOf(created.error);
      return reply.code(201).send(created.value);
    },
  );

  app.put(
    `${root}/requests/:requestId/cancellation`,
    {
      preValidation: app.requireCapability('regulations:request:create'),
      schema: {
        params: z.object({ requestId: z.uuid() }),
        response: { 200: closedRegulationRequestSchema },
      },
    },
    async (request) => {
      const cancelled = await regulations.cancelRegulationRequest({
        actor: actorOf(request),
        ...request.params,
        correlationId: request.id,
      });
      if (!cancelled.ok) throw problemOf(cancelled.error);
      return cancelled.value;
    },
  );
  return Promise.resolve();
};
