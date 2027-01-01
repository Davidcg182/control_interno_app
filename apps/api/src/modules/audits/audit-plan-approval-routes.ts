import { createHash } from 'node:crypto';
import type {
  addSignedPlanDocument,
  approveAuditPlan,
  downloadPlanDocument,
  getAuditPlan,
  startPlanVersion,
} from '@app/audits/application';
import {
  approveAuditPlanRequestSchema,
  auditPlanSchema,
  maxSignedPlanDocumentBytes,
  signedPlanDocumentContentType,
  startPlanVersionRequestSchema,
} from '@app/audits/contracts';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { binaryBodyParser } from '../../binary-body.ts';
import {
  type ClaimIdempotencyKey,
  claimResourceId,
  idempotencyHeaders,
  type UseCase,
} from '../../idempotent-requests.ts';
import { ProblemError } from '../../plugins/problem-details.ts';
import { actorOf } from '../../plugins/session.ts';
import { sendAttachment } from '../../send-attachment.ts';
import { planDto } from './audit-plan-dto.ts';

export interface AuditPlanApprovalRouteUseCases {
  claimIdempotencyKey: ClaimIdempotencyKey;
  getAuditPlan: UseCase<typeof getAuditPlan>;
  approveAuditPlan: UseCase<typeof approveAuditPlan>;
  addSignedPlanDocument: UseCase<typeof addSignedPlanDocument>;
  startPlanVersion: UseCase<typeof startPlanVersion>;
  downloadPlanDocument: UseCase<typeof downloadPlanDocument>;
}

const problems = {
  forbidden: [403, 'forbidden', 'You are not allowed to do this'],
  // Also for a plan or a document of another audit: nothing tells them apart.
  not_found: [404, 'not_found', 'No such audit'],
  signature_empty: [400, 'signature_empty', 'A signature has almost nothing drawn'],
  not_a_pdf: [400, 'not_a_pdf', 'The file is not a PDF'],
  reason_required: [400, 'validation_failed', 'The reason is not valid'],
  plan_approved: [409, 'plan_approved', 'The plan is already approved'],
  plan_changed: [409, 'plan_changed', 'The plan or its norms changed since it was read'],
  plan_not_approved: [409, 'plan_not_approved', 'The plan is not approved'],
  plan_annulled: [409, 'plan_annulled', 'A later version replaced that plan'],
  regulations_required: [409, 'regulations_required', 'The audit has no norms yet'],
  official_form_required: [409, 'official_form_required', 'There is no official form in force'],
  signature_not_in_form: [409, 'signature_not_in_form', 'The form has no box for a signature'],
  too_large: [413, 'payload_too_large', 'The file is too large'],
  busy: [503, 'reader_busy', 'Another document is being made'],
  pdf_unavailable: [503, 'pdf_unavailable', 'The PDF converter does not answer'],
} as const;

const problemOf = (error: keyof typeof problems) => {
  const [status, code, detail] = problems[error];
  return new ProblemError(status, code, detail);
};

const params = z.object({ auditId: z.uuid() });

// Above two signatures with every point, at twelve bytes a point (signatureLimits).
const maxApprovalBytes = 256 * 1024;

interface Options {
  auditPlan: AuditPlanApprovalRouteUseCases;
}

const currentPlan = async (
  auditPlan: AuditPlanApprovalRouteUseCases,
  request: FastifyRequest,
  auditId: string,
) => {
  const current = await auditPlan.getAuditPlan({ actor: actorOf(request), auditId });
  if (!current.ok) throw problemOf(current.error);
  return planDto(current.value);
};

export const auditPlanApprovalRoutes: FastifyPluginAsyncZod<Options> = async (
  app,
  { auditPlan },
) => {
  app.post(
    '/api/audits/:auditId/plan/approval',
    {
      preValidation: app.requireCapability('audits:audit:update'),
      bodyLimit: maxApprovalBytes,
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: {
        params,
        headers: idempotencyHeaders,
        body: approveAuditPlanRequestSchema,
        response: { 200: auditPlanSchema },
      },
    },
    async (request) => {
      const { auditId } = request.params;
      const { revision, signatures } = request.body;
      const approvalId = await claimResourceId(
        auditPlan.claimIdempotencyKey,
        request,
        'audits:plan:approve',
        { auditId, ...request.body },
      );
      const approved = await auditPlan.approveAuditPlan({
        actor: actorOf(request),
        auditId,
        approvalId,
        revision,
        signatures: {
          ...(signatures.lead_auditor ? { lead_auditor: signatures.lead_auditor } : {}),
          ...(signatures.process_owner ? { process_owner: signatures.process_owner } : {}),
        },
        correlationId: request.id,
      });
      if (!approved.ok) {
        if (approved.error === 'plan_incomplete') {
          throw new ProblemError(400, 'plan_incomplete', 'Some boxes of the plan are empty', {
            fields: approved.fields,
          });
        }
        // Unexpected: every design was inspected when registered. Thrown plain so it is logged.
        if (approved.error === 'failed') throw new Error('The audit plan could not be filled');
        throw problemOf(approved.error);
      }
      return currentPlan(auditPlan, request, auditId);
    },
  );

  app.post(
    '/api/audits/:auditId/plan/versions',
    {
      preValidation: app.requireCapability('audits:audit:update'),
      schema: {
        params,
        headers: idempotencyHeaders,
        body: startPlanVersionRequestSchema,
        response: { 201: auditPlanSchema },
      },
    },
    async (request, reply) => {
      const { auditId } = request.params;
      const { reason } = request.body;
      const planId = await claimResourceId(
        auditPlan.claimIdempotencyKey,
        request,
        'audits:plan:start_version',
        { auditId, reason },
      );
      const started = await auditPlan.startPlanVersion({
        actor: actorOf(request),
        auditId,
        planId,
        reason,
        correlationId: request.id,
      });
      if (!started.ok) throw problemOf(started.error);
      return reply.code(201).send(await currentPlan(auditPlan, request, auditId));
    },
  );

  // A POST because it leaves a trace, and so asks for the Origin of the app. Repeating it is safe.
  app.post(
    '/api/audits/:auditId/plan/documents/:documentId/downloads',
    {
      preValidation: app.requireCapability('audits:audit:read'),
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      schema: { params: params.extend({ documentId: z.uuid() }) },
    },
    async (request, reply) => {
      const document = await auditPlan.downloadPlanDocument({
        actor: actorOf(request),
        ...request.params,
        correlationId: request.id,
      });
      if (!document.ok) throw problemOf(document.error);
      return sendAttachment(reply, { name: 'FO-EM-03', format: 'pdf', bytes: document.value });
    },
  );

  await app.register(signedDocumentRoutes, { auditPlan });
};

const signedDocumentRoutes: FastifyPluginAsyncZod<Options> = (app, { auditPlan }) => {
  binaryBodyParser(app, signedPlanDocumentContentType, maxSignedPlanDocumentBytes);

  app.post(
    '/api/audits/:auditId/plan/versions/:planId/signed-documents',
    {
      bodyLimit: maxSignedPlanDocumentBytes,
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      onRequest: app.requireCapability('audits:audit:update'),
      schema: {
        params: params.extend({ planId: z.uuid() }),
        headers: idempotencyHeaders,
        body: z.instanceof(Buffer),
        response: { 201: auditPlanSchema },
      },
    },
    async (request, reply) => {
      const { auditId, planId } = request.params;
      const documentId = await claimResourceId(
        auditPlan.claimIdempotencyKey,
        request,
        'audits:plan:add_signed_document',
        { auditId, planId, sha256: createHash('sha256').update(request.body).digest('hex') },
      );
      const added = await auditPlan.addSignedPlanDocument({
        actor: actorOf(request),
        auditId,
        planId,
        documentId,
        bytes: request.body,
        correlationId: request.id,
      });
      if (!added.ok) throw problemOf(added.error);
      return reply.code(201).send(await currentPlan(auditPlan, request, auditId));
    },
  );
  return Promise.resolve();
};
