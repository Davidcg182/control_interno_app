import type { getAuditRegulations, changeAuditRegulations } from '@app/audits/application';
import { auditRegulationsSchema, changeAuditRegulationsRequestSchema } from '@app/audits/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ProblemError } from '../../plugins/problem-details.ts';
import { actorOf } from '../../plugins/session.ts';

type UseCase<T> = T extends (deps: never, input: infer I) => infer O ? (input: I) => O : never;

export interface AuditRegulationRouteUseCases {
  getAuditRegulations: UseCase<typeof getAuditRegulations>;
  changeAuditRegulations: UseCase<typeof changeAuditRegulations>;
}

const params = z.object({ auditId: z.uuid() });
const forbidden = () => new ProblemError(403, 'forbidden', 'You are not allowed to do this');
const notFound = () => new ProblemError(404, 'not_found', 'No such audit');
const refusals = {
  forbidden,
  not_found: notFound,
  too_many_codes: () =>
    new ProblemError(400, 'validation_failed', 'An audit takes at most 50 norms'),
  regulation_not_removable: () =>
    new ProblemError(
      403,
      'regulation_not_removable',
      'Only who added a norm, or who edits every audit, can remove it',
    ),
  plan_approved: () =>
    new ProblemError(409, 'plan_approved', 'The norms of an approved plan do not change'),
  regulation_in_use: () =>
    new ProblemError(409, 'regulation_in_use', 'A criterion of the plan refers to that norm'),
  regulations_required: () =>
    new ProblemError(409, 'regulations_required', 'An audit keeps at least one norm'),
};

// The national norms an audit is checked against. A PATCH names only what changes, so two people
// never undo each other; repeating it changes nothing, so it needs no Idempotency-Key.
export const auditRegulationRoutes: FastifyPluginAsyncZod<{
  audits: AuditRegulationRouteUseCases;
}> = (app, { audits }) => {
  app.get(
    '/api/audits/:auditId/regulations',
    {
      preValidation: app.requireCapability('audits:audit:read'),
      schema: { params, response: { 200: auditRegulationsSchema } },
    },
    async (request) => {
      const found = await audits.getAuditRegulations({
        actor: actorOf(request),
        auditId: request.params.auditId,
      });
      if (found.ok) return found.value;
      throw found.error === 'forbidden' ? forbidden() : notFound();
    },
  );

  app.patch(
    '/api/audits/:auditId/regulations',
    {
      preValidation: app.requireCapability('audits:audit:update'),
      schema: {
        params,
        body: changeAuditRegulationsRequestSchema,
        response: { 200: auditRegulationsSchema },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const { auditId } = request.params;
      const saved = await audits.changeAuditRegulations({
        actor,
        auditId,
        ...request.body,
        correlationId: request.id,
      });
      if (!saved.ok) {
        if (saved.error === 'unknown_codes') {
          throw new ProblemError(
            400,
            'unknown_regulation_codes',
            'Some codes are not national norms in force today',
            { codes: saved.codes },
          );
        }
        throw refusals[saved.error]();
      }
      const current = await audits.getAuditRegulations({ actor, auditId });
      if (!current.ok) throw notFound();
      return current.value;
    },
  );

  return Promise.resolve();
};
