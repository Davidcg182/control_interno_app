import type {
  addAuditParticipant,
  listAuditParticipants,
  removeAuditParticipant,
} from '@app/audits/application';
import { auditParticipantsSchema } from '@app/audits/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ProblemError } from '../../plugins/problem-details.ts';
import { actorOf } from '../../plugins/session.ts';

type UseCase<T> = T extends (deps: never, input: infer I) => infer O ? (input: I) => O : never;

export interface ParticipantRouteUseCases {
  listAuditParticipants: UseCase<typeof listAuditParticipants>;
  addAuditParticipant: UseCase<typeof addAuditParticipant>;
  removeAuditParticipant: UseCase<typeof removeAuditParticipant>;
}

const problems = {
  forbidden: [403, 'You are not allowed to do this'],
  not_found: [404, 'No such audit or participant'],
  lead_cannot_be_removed: [409, 'The lead auditor cannot be removed'],
} as const;

const problemOf = (error: keyof typeof problems) =>
  new ProblemError(problems[error][0], error, problems[error][1]);

const auditParams = z.object({ auditId: z.uuid() });
const participantParams = auditParams.extend({ userId: z.uuid() });

// Reading the audit is the route's capability; who may share it is the use case's rule.
export const participantRoutes: FastifyPluginAsyncZod<{ audits: ParticipantRouteUseCases }> = (
  app,
  { audits },
) => {
  const preValidation = app.requireCapability('audits:audit:read');
  const path = '/api/audits/:auditId/participants';

  app.get(
    path,
    {
      preValidation,
      schema: { params: auditParams, response: { 200: auditParticipantsSchema } },
    },
    async (request) => {
      const listed = await audits.listAuditParticipants({
        actor: actorOf(request),
        auditId: request.params.auditId,
      });
      if (!listed.ok) throw problemOf(listed.error);
      return listed.value;
    },
  );

  app.put(
    `${path}/:userId`,
    { preValidation, schema: { params: participantParams } },
    async (request, reply) => {
      const added = await audits.addAuditParticipant({
        actor: actorOf(request),
        ...request.params,
        correlationId: request.id,
      });
      if (!added.ok) throw problemOf(added.error);
      return reply.code(204).send();
    },
  );

  app.delete(
    `${path}/:userId`,
    { preValidation, schema: { params: participantParams } },
    async (request, reply) => {
      const removed = await audits.removeAuditParticipant({
        actor: actorOf(request),
        ...request.params,
        correlationId: request.id,
      });
      if (!removed.ok) throw problemOf(removed.error);
      return reply.code(204).send();
    },
  );

  return Promise.resolve();
};
