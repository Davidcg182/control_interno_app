import type { getAuditRegulations, setAuditRegulations } from '@app/audits/application';
import { auditRegulationsSchema, setAuditRegulationsRequestSchema } from '@app/audits/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ProblemError } from '../../plugins/problem-details.ts';
import { actorOf } from '../../plugins/session.ts';

type UseCase<T> = T extends (deps: never, input: infer I) => infer O ? (input: I) => O : never;

export interface AuditRegulationRouteUseCases {
  getAuditRegulations: UseCase<typeof getAuditRegulations>;
  setAuditRegulations: UseCase<typeof setAuditRegulations>;
}

const params = z.object({ auditId: z.uuid() });
const forbidden = () => new ProblemError(403, 'forbidden', 'You are not allowed to do this');
const notFound = () => new ProblemError(404, 'not_found', 'No such audit');

// The national norms an audit is checked against. A PUT replaces the whole choice: repeating it
// changes nothing, so it needs no Idempotency-Key.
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

  app.put(
    '/api/audits/:auditId/regulations',
    {
      preValidation: app.requireCapability('audits:audit:update'),
      schema: {
        params,
        body: setAuditRegulationsRequestSchema,
        response: { 200: auditRegulationsSchema },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const { auditId } = request.params;
      const saved = await audits.setAuditRegulations({
        actor,
        auditId,
        codes: request.body.codes,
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
        if (saved.error === 'forbidden') throw forbidden();
        if (saved.error === 'not_found') throw notFound();
        throw new ProblemError(400, 'validation_failed', 'An audit takes at most 50 norms');
      }
      const current = await audits.getAuditRegulations({ actor, auditId });
      if (!current.ok) throw notFound();
      return current.value;
    },
  );

  return Promise.resolve();
};
