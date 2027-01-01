import type {
  getPlanSuggestions,
  PlanSuggestionsView,
  rejectPlanSuggestion,
  suggestAuditPlan,
} from '@app/audits/application';
import { planSuggestionsSchema, suggestAuditPlanRequestSchema } from '@app/audits/contracts';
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

export interface AuditPlanSuggestionRouteUseCases {
  claimIdempotencyKey: ClaimIdempotencyKey;
  suggestAuditPlan: UseCase<typeof suggestAuditPlan>;
  getPlanSuggestions: UseCase<typeof getPlanSuggestions>;
  rejectPlanSuggestion: UseCase<typeof rejectPlanSuggestion>;
}

const busy = [503, 'assistant_busy', 'The assistant gave no usable answer'] as const;
const problems = {
  forbidden: [403, 'forbidden', 'You are not allowed to do this'],
  not_found: [404, 'not_found', 'No such audit or suggestion'],
  plan_approved: [409, 'plan_approved', 'An approved plan does not change'],
  suggestion_decided: [409, 'suggestion_decided', 'The suggestion is already in the plan'],
  daily_limit: [429, 'suggestions_daily_limit', 'The audit used its proposals of the day'],
  quota_exhausted: [503, 'service_limit_reached', 'The quota of the assistant is spent'],
  backup_available: [503, 'assistant_backup_available', 'The main assistant ran out of quota'],
  unavailable: busy,
  invalid_output: busy,
} as const;

const problemOf = (error: keyof typeof problems) => {
  const [status, code, detail] = problems[error];
  return new ProblemError(status, code, detail);
};

const params = z.object({ auditId: z.uuid() });
const suggestionParams = params.extend({ suggestionId: z.uuid() });

const suggestionsDto = (view: PlanSuggestionsView) => ({
  ...view,
  suggestions: [...view.suggestions],
});

export const auditPlanSuggestionRoutes: FastifyPluginAsyncZod<{
  auditPlan: AuditPlanSuggestionRouteUseCases;
}> = (app, { auditPlan }) => {
  const preValidation = app.requireCapability('audits:audit:update');
  const url = '/api/audits/:auditId/plan/suggestions';

  app.get(
    url,
    { preValidation, schema: { params, response: { 200: planSuggestionsSchema } } },
    async (request) => {
      const found = await auditPlan.getPlanSuggestions({
        actor: actorOf(request),
        ...request.params,
      });
      if (!found.ok) throw problemOf(found.error);
      return suggestionsDto(found.value);
    },
  );

  // The key keeps a repeat from spending the daily quota again.
  app.post(
    url,
    {
      preValidation,
      config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
      schema: {
        params,
        headers: idempotencyHeaders,
        body: suggestAuditPlanRequestSchema.nullish(),
        response: { 200: planSuggestionsSchema },
      },
    },
    async (request) => {
      const proposalId = await claimResourceId(
        auditPlan.claimIdempotencyKey,
        request,
        'audits:plan_proposal:create',
        request.params,
      );
      const suggested = await auditPlan.suggestAuditPlan({
        actor: actorOf(request),
        ...request.params,
        proposalId,
        useBackup: request.body?.useBackup ?? false,
        correlationId: request.id,
      });
      if (suggested.ok) return suggestionsDto(suggested.value);
      if (suggested.error === 'missing_plan_data') {
        throw new ProblemError(
          409,
          'suggestions_need_plan_data',
          'The plan lacks what the suggestions start from',
          { missing: suggested.missing },
        );
      }
      throw problemOf(suggested.error);
    },
  );

  // Rejecting twice changes nothing, so it needs no Idempotency-Key.
  app.post(
    `${url}/:suggestionId/rejection`,
    { preValidation, schema: { params: suggestionParams, response: { 204: z.null() } } },
    async (request, reply) => {
      const rejected = await auditPlan.rejectPlanSuggestion({
        actor: actorOf(request),
        ...request.params,
        correlationId: request.id,
      });
      if (!rejected.ok) throw problemOf(rejected.error);
      return reply.status(204).send(null);
    },
  );

  return Promise.resolve();
};
