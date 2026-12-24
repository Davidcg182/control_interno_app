import { createHash } from 'node:crypto';
import type {
  addCorpusSource,
  approveCorpusVersion,
  compareCorpusVersion,
  dismissCorpusVersion,
  getCorpusOverview,
  listPendingRegulationRequests,
  reactivateCorpusSource,
  requestIngestion,
  resolveRegulationRequest,
  retireCorpusSource,
} from '@app/regulations/application';
import {
  addCorpusSourceRequestSchema,
  addedCorpusSourceSchema,
  approveCorpusVersionRequestSchema,
  approvedCorpusVersionSchema,
  closedRegulationRequestSchema,
  corpusOverviewSchema,
  corpusVersionComparisonSchema,
  dismissCorpusVersionRequestSchema,
  dismissedCorpusVersionSchema,
  guideFileQuerySchema,
  ingestionRequestSchema,
  maxGuideFileBytes,
  pendingRegulationRequestsSchema,
  reactivateCorpusSourceRequestSchema,
  reactivatedCorpusSourceSchema,
  requestedIngestionSchema,
  resolveRegulationRequestSchema,
  retireCorpusSourceRequestSchema,
  retiredCorpusSourceSchema,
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

export interface OperatorRegulationRouteUseCases {
  claimIdempotencyKey: ClaimIdempotencyKey;
  getCorpusOverview: UseCase<typeof getCorpusOverview>;
  compareCorpusVersion: UseCase<typeof compareCorpusVersion>;
  addCorpusSource: UseCase<typeof addCorpusSource>;
  requestIngestion: UseCase<typeof requestIngestion>;
  approveCorpusVersion: UseCase<typeof approveCorpusVersion>;
  dismissCorpusVersion: UseCase<typeof dismissCorpusVersion>;
  retireCorpusSource: UseCase<typeof retireCorpusSource>;
  reactivateCorpusSource: UseCase<typeof reactivateCorpusSource>;
  listPendingRegulationRequests: UseCase<typeof listPendingRegulationRequests>;
  resolveRegulationRequest: UseCase<typeof resolveRegulationRequest>;
}

const invalid = (detail: string) => [400, 'validation_failed', detail] as const;

const problems = {
  forbidden: [403, 'forbidden', 'You are not allowed to do this'],
  source_not_found: [404, 'not_found', 'No such source'],
  request_not_found: [404, 'not_found', 'No such request'],
  version_not_found: [404, 'not_found', 'No such version'],
  invalid_code: invalid('The code is not valid'),
  invalid_title: invalid('The title is not valid'),
  invalid_kind: invalid('The kind does not match the code'),
  invalid_url: invalid('The URL is not valid'),
  invalid_article_prefix: invalid('An article prefix is not valid'),
  invalid_compiles_into: invalid('The decree it compiles into is not valid'),
  invalid_official_version: invalid('The official version is not valid'),
  invalid_source_file: invalid('The file name is not valid'),
  invalid_note: invalid('The note is not valid'),
  invalid_response: invalid('The response is not valid'),
  invalid_approved_by: invalid('The signature is not valid'),
  invalid_retired_by: invalid('The signature is not valid'),
  invalid_effective_date: invalid('The effective date is not valid'),
  invalid_retired_from: invalid('The retirement date is not valid'),
  source_host_not_allowed: [400, 'source_host_not_allowed', 'The host of the URL is not allowed'],
  unknown_compiles_into: [400, 'unknown_compiles_into', 'Register the compiling decree first'],
  not_a_pdf: [400, 'not_a_pdf', 'The file is not a PDF'],
  source_already_registered: [409, 'source_already_registered', 'The code is already registered'],
  source_needs_file: [409, 'source_needs_file', 'A guide is loaded from its PDF'],
  source_needs_url: [409, 'source_needs_url', 'A law or decree is loaded from its URL'],
  ingestion_in_progress: [409, 'ingestion_in_progress', 'The source is already being loaded'],
  already_approved: [409, 'already_approved', 'The version is already approved'],
  version_dismissed: [409, 'version_dismissed', 'The version was dismissed'],
  effective_from_not_after_current: [
    409,
    'effective_from_not_after_current',
    'The date must be after the last approval or retirement of the source',
  ],
  nothing_to_retire: [409, 'nothing_to_retire', 'The source has no approved version'],
  not_retired: [409, 'not_retired', 'The source is not retired'],
  request_closed: [409, 'request_closed', 'The request is already closed'],
  already_retired: [409, 'already_retired', 'The source is already retired'],
  retired_from_not_after_current: [
    409,
    'retired_from_not_after_current',
    'The date must be after the last approval of the source',
  ],
} as const;

const problemOf = (error: keyof typeof problems) => {
  const [status, code, detail] = problems[error];
  return new ProblemError(status, code, detail);
};

const root = '/api/operator/regulations';
const sourceParams = z.object({ code: z.string().min(1).max(40) });
const requestParams = z.object({ entityId: z.uuid(), requestId: z.uuid() });
const versionParams = z.object({ versionId: z.uuid() });
// Each ingestion downloads a page and spends the embedding quota.
const ingestionRateLimit = { max: 10, timeWindow: '1 minute' };

interface Options {
  regulations: OperatorRegulationRouteUseCases;
}

export const operatorRegulationRoutes: FastifyPluginAsyncZod<Options> = async (
  app,
  { regulations },
) => {
  const claim = regulations.claimIdempotencyKey;

  app.get(
    root,
    {
      preValidation: app.requireCapability('regulations:source:read'),
      schema: { response: { 200: corpusOverviewSchema } },
    },
    async (request) => {
      const overview = await regulations.getCorpusOverview({ actor: actorOf(request) });
      if (!overview.ok) throw problemOf(overview.error);
      return { sources: overview.value };
    },
  );

  app.post(
    `${root}/sources`,
    {
      preValidation: app.requireCapability('regulations:source:create'),
      schema: {
        headers: idempotencyHeaders,
        body: addCorpusSourceRequestSchema,
        response: { 201: addedCorpusSourceSchema },
      },
    },
    async (request, reply) => {
      const { articlePrefixes, compilesInto, ...source } = request.body;
      const sourceId = await claimResourceId(
        claim,
        request,
        'regulations:source:create',
        request.body,
      );
      const added = await regulations.addCorpusSource({
        actor: actorOf(request),
        sourceId,
        ...source,
        ...(articlePrefixes ? { articlePrefixes } : {}),
        ...(compilesInto ? { compilesInto } : {}),
        correlationId: request.id,
      });
      if (!added.ok) throw problemOf(added.error);
      return reply.code(201).send({ code: source.code });
    },
  );

  app.post(
    `${root}/sources/:code/ingestions`,
    {
      config: { rateLimit: ingestionRateLimit },
      preValidation: app.requireCapability('regulations:version:ingest'),
      schema: {
        params: sourceParams,
        headers: idempotencyHeaders,
        body: ingestionRequestSchema,
        response: { 202: requestedIngestionSchema },
      },
    },
    async (request, reply) => {
      const input = { ...request.params, ...request.body };
      const operation = 'regulations:version:ingest';
      const requested = await regulations.requestIngestion({
        actor: actorOf(request),
        ingestionId: await claimResourceId(claim, request, operation, input),
        ...input,
        correlationId: request.id,
      });
      if (!requested.ok) throw problemOf(requested.error);
      return reply.code(202).send(requested.value);
    },
  );

  await app.register(guideFileRoute, { regulations });

  app.post(
    `${root}/sources/:code/retirements`,
    {
      preValidation: app.requireCapability('regulations:source:retire'),
      schema: {
        params: sourceParams,
        headers: idempotencyHeaders,
        body: retireCorpusSourceRequestSchema,
        response: { 201: retiredCorpusSourceSchema },
      },
    },
    async (request, reply) => {
      const input = { ...request.params, ...request.body };
      const retired = await regulations.retireCorpusSource({
        actor: actorOf(request),
        retirementId: await claimResourceId(claim, request, 'regulations:source:retire', input),
        ...input,
        correlationId: request.id,
      });
      if (!retired.ok) throw problemOf(retired.error);
      return reply.code(201).send(retired.value);
    },
  );

  app.post(
    `${root}/sources/:code/reactivations`,
    {
      preValidation: app.requireCapability('regulations:source:reactivate'),
      schema: {
        params: sourceParams,
        headers: idempotencyHeaders,
        body: reactivateCorpusSourceRequestSchema,
        response: { 201: reactivatedCorpusSourceSchema },
      },
    },
    async (request, reply) => {
      const input = { ...request.params, ...request.body };
      const operation = 'regulations:source:reactivate';
      const reactivated = await regulations.reactivateCorpusSource({
        actor: actorOf(request),
        reactivationId: await claimResourceId(claim, request, operation, input),
        ...input,
        correlationId: request.id,
      });
      if (!reactivated.ok) throw problemOf(reactivated.error);
      return reply.code(201).send(reactivated.value);
    },
  );

  app.get(
    `${root}/requests`,
    {
      preValidation: app.requireCapability('regulations:request:resolve'),
      schema: { response: { 200: pendingRegulationRequestsSchema } },
    },
    async (request) => {
      const listed = await regulations.listPendingRegulationRequests({ actor: actorOf(request) });
      if (!listed.ok) throw problemOf(listed.error);
      return { requests: listed.value };
    },
  );

  app.put(
    `${root}/requests/:entityId/:requestId/resolution`,
    {
      preValidation: app.requireCapability('regulations:request:resolve'),
      schema: {
        params: requestParams,
        body: resolveRegulationRequestSchema,
        response: { 200: closedRegulationRequestSchema },
      },
    },
    async (request) => {
      const resolved = await regulations.resolveRegulationRequest({
        actor: actorOf(request),
        ...request.params,
        ...request.body,
        correlationId: request.id,
      });
      if (!resolved.ok) throw problemOf(resolved.error);
      return resolved.value;
    },
  );

  app.get(
    `${root}/versions/:versionId/comparison`,
    {
      preValidation: app.requireCapability('regulations:source:read'),
      schema: { params: versionParams, response: { 200: corpusVersionComparisonSchema } },
    },
    async (request) => {
      const compared = await regulations.compareCorpusVersion({
        actor: actorOf(request),
        ...request.params,
      });
      if (!compared.ok) throw problemOf(compared.error);
      return compared.value;
    },
  );

  app.put(
    `${root}/versions/:versionId/approval`,
    {
      preValidation: app.requireCapability('regulations:version:approve'),
      schema: {
        params: versionParams,
        body: approveCorpusVersionRequestSchema,
        response: { 200: approvedCorpusVersionSchema },
      },
    },
    async (request) => {
      const approved = await regulations.approveCorpusVersion({
        actor: actorOf(request),
        ...request.params,
        ...request.body,
        correlationId: request.id,
      });
      if (!approved.ok) throw problemOf(approved.error);
      return approved.value;
    },
  );

  app.put(
    `${root}/versions/:versionId/dismissal`,
    {
      preValidation: app.requireCapability('regulations:version:dismiss'),
      schema: {
        params: versionParams,
        body: dismissCorpusVersionRequestSchema,
        response: { 200: dismissedCorpusVersionSchema },
      },
    },
    async (request) => {
      const dismissed = await regulations.dismissCorpusVersion({
        actor: actorOf(request),
        ...request.params,
        ...request.body,
        correlationId: request.id,
      });
      if (!dismissed.ok) throw problemOf(dismissed.error);
      return dismissed.value;
    },
  );
};

// In its own plugin, so no other route reads a PDF nor a body this large. The permission goes in
// onRequest: preValidation runs after the body is read.
const guideFileRoute: FastifyPluginAsyncZod<Options> = (app, { regulations }) => {
  app.removeAllContentTypeParsers();
  app.addContentTypeParser(
    'application/pdf',
    { parseAs: 'buffer', bodyLimit: maxGuideFileBytes },
    (_request, body, done) => {
      done(null, body);
    },
  );

  app.post(
    `${root}/sources/:code/files`,
    {
      bodyLimit: maxGuideFileBytes,
      config: { rateLimit: ingestionRateLimit },
      onRequest: app.requireCapability('regulations:version:ingest'),
      schema: {
        params: sourceParams,
        headers: idempotencyHeaders,
        querystring: guideFileQuerySchema,
        body: z.instanceof(Buffer),
        response: { 202: requestedIngestionSchema },
      },
    },
    async (request, reply) => {
      const { code } = request.params;
      const { officialVersion, fileName } = request.query;
      const ingestionId = await claimResourceId(
        regulations.claimIdempotencyKey,
        request,
        'regulations:version:ingest_file',
        {
          code,
          officialVersion,
          fileName,
          sha256: createHash('sha256').update(request.body).digest('hex'),
        },
      );
      const requested = await regulations.requestIngestion({
        actor: actorOf(request),
        ingestionId,
        code,
        file: { officialVersion, sourceFile: fileName, bytes: request.body },
        correlationId: request.id,
      });
      if (!requested.ok) throw problemOf(requested.error);
      return reply.code(202).send(requested.value);
    },
  );
  return Promise.resolve();
};
