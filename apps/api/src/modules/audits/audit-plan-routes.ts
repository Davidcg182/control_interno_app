import type {
  AuditPlanView,
  downloadAuditPlan,
  getAuditPlan,
  getAuditPlanForm,
  saveAuditPlan,
} from '@app/audits/application';
import {
  auditPlanFormSchema,
  auditPlanSchema,
  downloadAuditPlanRequestSchema,
  saveAuditPlanRequestSchema,
} from '@app/audits/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { UseCase } from '../../idempotent-requests.ts';
import { ProblemError } from '../../plugins/problem-details.ts';
import { actorOf } from '../../plugins/session.ts';
import { sendAttachment } from '../../send-attachment.ts';

export interface AuditPlanRouteUseCases {
  getAuditPlan: UseCase<typeof getAuditPlan>;
  saveAuditPlan: UseCase<typeof saveAuditPlan>;
  getAuditPlanForm: UseCase<typeof getAuditPlanForm>;
  downloadAuditPlan: UseCase<typeof downloadAuditPlan>;
}

const problems = {
  forbidden: [403, 'forbidden', 'You are not allowed to do this'],
  not_found: [404, 'not_found', 'No such audit'],
  plan_approved: [409, 'plan_approved', 'An approved plan does not change'],
  plan_changed: [409, 'plan_changed', 'Somebody else changed the plan since it was read'],
  criterion_regulation_not_chosen: [
    409,
    'criterion_regulation_not_chosen',
    'A criterion refers to a norm the audit does not have',
  ],
  regulations_required: [409, 'regulations_required', 'The audit has no norms yet'],
  busy: [503, 'reader_busy', 'Another document is being made'],
  pdf_unavailable: [503, 'pdf_unavailable', 'The PDF converter does not answer'],
} as const;

const problemOf = (error: keyof typeof problems) => {
  const [status, code, detail] = problems[error];
  return new ProblemError(status, code, detail);
};

const params = z.object({ auditId: z.uuid() });

// Above a plan with every limit full, at three bytes a character (auditPlanLimits).
const maxPlanBytes = 512 * 1024;

const planDto = ({ lastChange, ...plan }: AuditPlanView) => ({
  ...plan,
  content: {
    ...plan.content,
    criteria: [...plan.content.criteria],
    agenda: [...plan.content.agenda],
  },
  lastChange: lastChange && { ...lastChange, at: lastChange.at.toISOString() },
});

// A download is a POST: it pins the version of the form and leaves a trace, and so asks for the
// Origin of the app. Repeating it is safe, so it needs no Idempotency-Key.
export const auditPlanRoutes: FastifyPluginAsyncZod<{ auditPlan: AuditPlanRouteUseCases }> = (
  app,
  { auditPlan },
) => {
  const preValidation = app.requireCapability('audits:audit:read');

  app.get(
    '/api/audits/:auditId/plan',
    { preValidation, schema: { params, response: { 200: auditPlanSchema } } },
    async (request) => {
      const found = await auditPlan.getAuditPlan({ actor: actorOf(request), ...request.params });
      if (!found.ok) throw problemOf(found.error);
      return planDto(found.value);
    },
  );

  // The revision makes a repeat harmless, so it needs no Idempotency-Key.
  app.put(
    '/api/audits/:auditId/plan',
    {
      preValidation: app.requireCapability('audits:audit:update'),
      bodyLimit: maxPlanBytes,
      schema: { params, body: saveAuditPlanRequestSchema, response: { 200: auditPlanSchema } },
    },
    async (request) => {
      const actor = actorOf(request);
      const saved = await auditPlan.saveAuditPlan({
        actor,
        ...request.params,
        ...request.body,
        correlationId: request.id,
      });
      if (!saved.ok) {
        if (saved.error === 'dates_out_of_order') {
          throw new ProblemError(
            400,
            'plan_dates_out_of_order',
            'Some dates or times end before they start',
            { fields: saved.fields },
          );
        }
        throw problemOf(saved.error);
      }
      const current = await auditPlan.getAuditPlan({ actor, ...request.params });
      if (!current.ok) throw problemOf(current.error);
      return planDto(current.value);
    },
  );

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
