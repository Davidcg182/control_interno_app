import type { downloadAuditPlan, getAuditPlanForm } from '@app/audits/application';
import { auditPlanFormSchema, downloadAuditPlanRequestSchema } from '@app/audits/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { UseCase } from '../../idempotent-requests.ts';
import { ProblemError } from '../../plugins/problem-details.ts';
import { actorOf } from '../../plugins/session.ts';
import { sendAttachment } from '../../send-attachment.ts';

export interface AuditPlanRouteUseCases {
  getAuditPlanForm: UseCase<typeof getAuditPlanForm>;
  downloadAuditPlan: UseCase<typeof downloadAuditPlan>;
}

const problems = {
  forbidden: [403, 'forbidden', 'You are not allowed to do this'],
  not_found: [404, 'not_found', 'No such audit'],
  busy: [503, 'reader_busy', 'Another document is being made'],
  pdf_unavailable: [503, 'pdf_unavailable', 'The PDF converter does not answer'],
} as const;

const problemOf = (error: keyof typeof problems) => {
  const [status, code, detail] = problems[error];
  return new ProblemError(status, code, detail);
};

const params = z.object({ auditId: z.uuid() });

// A download is a POST: it pins the version of the form and leaves a trace, and so asks for the
// Origin of the app. Repeating it is safe, so it needs no Idempotency-Key.
export const auditPlanRoutes: FastifyPluginAsyncZod<{ auditPlan: AuditPlanRouteUseCases }> = (
  app,
  { auditPlan },
) => {
  const preValidation = app.requireCapability('audits:audit:read');

  app.get(
    '/api/audits/:auditId/plan/form',
    { preValidation, schema: { params, response: { 200: auditPlanFormSchema } } },
    async (request) => {
      const found = await auditPlan.getAuditPlanForm({
        actor: actorOf(request),
        ...request.params,
      });
      if (!found.ok) throw problemOf(found.error);
      return found.value;
    },
  );

  app.post(
    '/api/audits/:auditId/plan/downloads',
    {
      preValidation,
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      schema: { params, body: downloadAuditPlanRequestSchema },
    },
    async (request, reply) => {
      const { output } = request.body;
      const plan = await auditPlan.downloadAuditPlan({
        actor: actorOf(request),
        ...request.params,
        output,
        correlationId: request.id,
      });
      if (!plan.ok) {
        // Unexpected: every design was inspected when registered. Thrown plain so it is logged.
        if (plan.error === 'failed') throw new Error('The audit plan could not be filled');
        throw problemOf(plan.error);
      }
      return sendAttachment(reply, { name: 'FO-EM-03', format: output, bytes: plan.value });
    },
  );

  return Promise.resolve();
};
