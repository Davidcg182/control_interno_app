import { createHash } from 'node:crypto';
import type {
  annulAnnualAuditPlan,
  downloadAnnualAuditPlan,
  listAnnualAuditPlans,
  registerAnnualAuditPlan,
} from '@app/audits/application';
import {
  type AnnualAuditPlansDto,
  annualAuditPlansSchema,
  annualPlanContentType,
  annulAnnualAuditPlanRequestSchema,
  maxAnnualPlanBytes,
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
import { signedDto } from './audit-plan-dto.ts';

export interface AnnualAuditPlanRouteUseCases {
  claimIdempotencyKey: ClaimIdempotencyKey;
  listAnnualAuditPlans: UseCase<typeof listAnnualAuditPlans>;
  registerAnnualAuditPlan: UseCase<typeof registerAnnualAuditPlan>;
  annulAnnualAuditPlan: UseCase<typeof annulAnnualAuditPlan>;
  downloadAnnualAuditPlan: UseCase<typeof downloadAnnualAuditPlan>;
}

const problems = {
  forbidden: [403, 'forbidden', 'You are not allowed to do this'],
  // Also for the version of another entity: nothing tells them apart.
  not_found: [404, 'not_found', 'No such annual plan'],
  invalid_year: [400, 'validation_failed', 'The year is not valid'],
  invalid_reason: [400, 'validation_failed', 'The reason is not valid'],
  not_a_pdf: [400, 'not_a_pdf', 'The file is not a PDF'],
  not_latest: [409, 'not_latest', 'Only the last version of a year can be annulled'],
  too_large: [413, 'payload_too_large', 'The file is too large'],
} as const;

const problemOf = (error: keyof typeof problems) => {
  const [status, code, detail] = problems[error];
  return new ProblemError(status, code, detail);
};

interface Options {
  annualAuditPlans: AnnualAuditPlanRouteUseCases;
}

const currentPlans = async (
  annualAuditPlans: AnnualAuditPlanRouteUseCases,
  request: FastifyRequest,
): Promise<AnnualAuditPlansDto> => {
  const listed = await annualAuditPlans.listAnnualAuditPlans({ actor: actorOf(request) });
  if (!listed.ok) throw problemOf(listed.error);
  return {
    years: listed.value.years.map(({ year, versions }) => ({
      year,
      versions: versions.map(({ annulment, ...version }) => ({
        ...signedDto(version),
        annulment: annulment && signedDto(annulment),
      })),
    })),
  };
};

const versionParams = z.object({ versionId: z.uuid() });

export const annualAuditPlanRoutes: FastifyPluginAsyncZod<Options> = async (
  app,
  { annualAuditPlans },
) => {
  app.get(
    '/api/annual-audit-plans',
    {
      preValidation: app.requireCapability('audits:annual_plan:read'),
      schema: { response: { 200: annualAuditPlansSchema } },
    },
    (request) => currentPlans(annualAuditPlans, request),
  );

  // A GET, unlike the documents of an audit: downloading it leaves no trace.
  app.get(
    '/api/annual-audit-plans/versions/:versionId/file',
    {
      preValidation: app.requireCapability('audits:annual_plan:read'),
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      schema: { params: versionParams },
    },
    async (request, reply) => {
      const found = await annualAuditPlans.downloadAnnualAuditPlan({
        actor: actorOf(request),
        versionId: request.params.versionId,
      });
      if (!found.ok) throw problemOf(found.error);
      const { bytes, year, version } = found.value;
      const name = `plan-anual-${String(year)}-v${String(version)}`;
      return sendAttachment(reply, { name, format: 'pdf', bytes });
    },
  );

  // Without a key: repeating it answers the annulment that was kept.
  app.put(
    '/api/annual-audit-plans/versions/:versionId/annulment',
    {
      preValidation: app.requireCapability('audits:annual_plan:annul'),
      schema: {
        params: versionParams,
        body: annulAnnualAuditPlanRequestSchema,
        response: { 200: annualAuditPlansSchema },
      },
    },
    async (request) => {
      const annulled = await annualAuditPlans.annulAnnualAuditPlan({
        actor: actorOf(request),
        versionId: request.params.versionId,
        reason: request.body.reason,
        correlationId: request.id,
      });
      if (!annulled.ok) throw problemOf(annulled.error);
      return currentPlans(annualAuditPlans, request);
    },
  );

  await app.register(uploadRoutes, { annualAuditPlans });
};

const uploadRoutes: FastifyPluginAsyncZod<Options> = (app, { annualAuditPlans }) => {
  binaryBodyParser(app, annualPlanContentType, maxAnnualPlanBytes);

  app.post(
    '/api/annual-audit-plans/:year/versions',
    {
      bodyLimit: maxAnnualPlanBytes,
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      onRequest: app.requireCapability('audits:annual_plan:register'),
      schema: {
        params: z.object({
          year: z
            .string()
            .regex(/^\d{4}$/)
            .transform(Number),
        }),
        headers: idempotencyHeaders,
        body: z.instanceof(Buffer),
        response: { 201: annualAuditPlansSchema },
      },
    },
    async (request, reply) => {
      const { year } = request.params;
      const versionId = await claimResourceId(
        annualAuditPlans.claimIdempotencyKey,
        request,
        'audits:annual_plan:register',
        { year, sha256: createHash('sha256').update(request.body).digest('hex') },
      );
      const registered = await annualAuditPlans.registerAnnualAuditPlan({
        actor: actorOf(request),
        year,
        versionId,
        bytes: request.body,
        correlationId: request.id,
      });
      if (!registered.ok) throw problemOf(registered.error);
      return reply.code(201).send(await currentPlans(annualAuditPlans, request));
    },
  );
  return Promise.resolve();
};
