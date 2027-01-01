import { createHash } from 'node:crypto';
import type {
  assignAuditLead,
  AuditOverview,
  AuditView,
  createAudit,
  getAudit,
  getAuditOverview,
  listAudits,
  listLeadCandidates,
} from '@app/audits/application';
import {
  assignAuditLeadRequestSchema,
  type AuditDto,
  auditListSchema,
  type AuditOverviewDto,
  auditOverviewSchema,
  auditSchema,
  createAuditRequestSchema,
  leadCandidatesSchema,
} from '@app/audits/contracts';
import type { claimIdempotencyKey } from '@app/platform/application';
import { idempotencyKeyHeader } from '@app/platform/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ProblemError } from '../../plugins/problem-details.ts';
import { actorOf } from '../../plugins/session.ts';

type UseCase<T> = T extends (deps: never, input: infer I) => infer O ? (input: I) => O : never;

export interface AuditRouteUseCases {
  claimIdempotencyKey: UseCase<typeof claimIdempotencyKey>;
  createAudit: UseCase<typeof createAudit>;
  getAudit: UseCase<typeof getAudit>;
  listAudits: UseCase<typeof listAudits>;
  getAuditOverview: UseCase<typeof getAuditOverview>;
  assignAuditLead: UseCase<typeof assignAuditLead>;
  listLeadCandidates: UseCase<typeof listLeadCandidates>;
}

const toDto = (audit: AuditView): AuditDto => ({
  ...audit,
  createdAt: audit.createdAt.toISOString(),
});

const overviewDto = ({ audits, truncated }: AuditOverview): AuditOverviewDto => ({
  audits: audits.map(({ plan, ...audit }) => ({
    ...audit,
    plan: { ...plan, pendingSignatures: [...plan.pendingSignatures] },
  })),
  truncated,
});

const forbidden = () => new ProblemError(403, 'forbidden', 'You are not allowed to do this');
// The same answer whatever the reason, so it says nothing about users of other entities.
const leadNotAssignable = () =>
  new ProblemError(422, 'lead_not_assignable', 'That person cannot lead an audit');

export const auditRoutes: FastifyPluginAsyncZod<{ audits: AuditRouteUseCases }> = (
  app,
  { audits },
) => {
  app.post(
    '/api/audits',
    {
      preValidation: app.requireCapability('audits:audit:create'),
      schema: {
        headers: z.looseObject({ [idempotencyKeyHeader]: z.uuid() }),
        body: createAuditRequestSchema,
        response: { 201: auditSchema },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      // The validated body (title already trimmed) is the fingerprint of the request.
      const requestHash = createHash('sha256').update(JSON.stringify(request.body)).digest('hex');
      const claimed = await audits.claimIdempotencyKey({
        entityId: actor.entityId,
        userId: actor.userId,
        key: request.headers[idempotencyKeyHeader],
        operation: 'audits:audit:create',
        requestHash,
      });
      if (!claimed.ok) {
        throw new ProblemError(
          422,
          'idempotency_key_reused',
          'This Idempotency-Key was already used for another request',
        );
      }
      const created = await audits.createAudit({
        actor,
        auditId: claimed.value.resourceId,
        title: request.body.title,
        leadUserId: request.body.leadUserId,
        correlationId: request.id,
      });
      if (!created.ok) {
        if (created.error === 'forbidden') throw forbidden();
        if (created.error === 'lead_not_assignable') throw leadNotAssignable();
        throw new ProblemError(400, 'validation_failed', 'The title must have 3 to 200 characters');
      }
      return reply.code(201).send(toDto(created.value));
    },
  );

  app.get(
    '/api/audits',
    {
      preValidation: app.requireCapability('audits:audit:read'),
      schema: { response: { 200: auditListSchema } },
    },
    async (request) => {
      const listed = await audits.listAudits({ actor: actorOf(request) });
      if (!listed.ok) throw forbidden();
      return { audits: listed.value.map(toDto) };
    },
  );

  app.get(
    '/api/audit-overview',
    {
      preValidation: app.requireCapability('audits:audit:read'),
      schema: { response: { 200: auditOverviewSchema } },
    },
    async (request) => {
      const found = await audits.getAuditOverview({ actor: actorOf(request) });
      if (!found.ok) throw forbidden();
      return overviewDto(found.value);
    },
  );

  app.get(
    '/api/audits/:auditId',
    {
      preValidation: app.requireCapability('audits:audit:read'),
      schema: { params: z.object({ auditId: z.uuid() }), response: { 200: auditSchema } },
    },
    async (request) => {
      const found = await audits.getAudit({
        actor: actorOf(request),
        auditId: request.params.auditId,
      });
      if (found.ok) return toDto(found.value);
      if (found.error === 'forbidden') throw forbidden();
      throw new ProblemError(404, 'not_found', 'No such audit');
    },
  );

  app.put(
    '/api/audits/:auditId/lead',
    {
      preValidation: app.requireCapability('audits:participant:assign_all'),
      schema: { params: z.object({ auditId: z.uuid() }), body: assignAuditLeadRequestSchema },
    },
    async (request, reply) => {
      const assigned = await audits.assignAuditLead({
        actor: actorOf(request),
        auditId: request.params.auditId,
        userId: request.body.userId,
        correlationId: request.id,
      });
      if (assigned.ok) return reply.code(204).send();
      if (assigned.error === 'forbidden') throw forbidden();
      if (assigned.error === 'lead_not_assignable') throw leadNotAssignable();
      throw new ProblemError(404, 'not_found', 'No such audit');
    },
  );

  // Who may see the candidates is the use case's rule: creating or reassigning.
  app.get(
    '/api/audit-lead-candidates',
    {
      preValidation: app.requireCapability('audits:audit:read'),
      schema: { response: { 200: leadCandidatesSchema } },
    },
    async (request) => {
      const listed = await audits.listLeadCandidates({ actor: actorOf(request) });
      if (!listed.ok) throw forbidden();
      return { candidates: listed.value };
    },
  );

  return Promise.resolve();
};
