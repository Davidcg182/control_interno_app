import { createHash } from 'node:crypto';
import type {
  annulFormTemplateVersion,
  DesignRejection,
  getBaseForm,
  inspectFormDesign,
  listFormTemplates,
  registerFormTemplateVersion,
} from '@app/platform/application';
import {
  annulFormVersionRequestSchema,
  annulledFormVersionSchema,
  formDesignContentType,
  formTemplateListSchema,
  type FormDesignIssueDto,
  inspectedFormDesignSchema,
  inspectFormDesignQuerySchema,
  maxFormDesignBytes,
  registeredFormVersionSchema,
  registerFormVersionQuerySchema,
} from '@app/platform/contracts';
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

export interface FormTemplateRouteUseCases {
  claimIdempotencyKey: ClaimIdempotencyKey;
  getBaseForm: UseCase<typeof getBaseForm>;
  listFormTemplates: UseCase<typeof listFormTemplates>;
  inspectFormDesign: UseCase<typeof inspectFormDesign>;
  registerFormTemplateVersion: UseCase<typeof registerFormTemplateVersion>;
  annulFormTemplateVersion: UseCase<typeof annulFormTemplateVersion>;
}

const invalid = (detail: string) => [400, 'validation_failed', detail] as const;

const problems = {
  forbidden: [403, 'forbidden', 'You are not allowed to do this'],
  unknown_form: [404, 'not_found', 'No such form'],
  version_not_found: [404, 'not_found', 'No such version'],
  invalid_code: invalid('The code is not valid'),
  invalid_form_version: invalid('The version is not valid'),
  invalid_title: invalid('The title is not valid'),
  invalid_effective_date: invalid('The effective date is not valid'),
  invalid_source_file: invalid('The file name is not valid'),
  invalid_note: invalid('The note is not valid'),
  unsupported_file_extension: [400, 'unsupported_file_extension', 'Only .docx files are allowed'],
  not_a_docx: [400, 'not_a_docx', 'The file is not a readable .docx'],
  macro_enabled: [400, 'macro_enabled', 'The file has macros'],
  external_content: [400, 'external_content', 'The file takes content from outside'],
  too_large: [413, 'payload_too_large', 'The file is too large'],
  busy: [503, 'reader_busy', 'Another file is being read'],
  duplicate_version: [409, 'duplicate_version', 'The version is already registered'],
  duplicate_effective_date: [409, 'duplicate_effective_date', 'Another version has that date'],
  not_latest: [409, 'not_latest', 'Only the last version can be annulled'],
} as const;

// Enough to correct the design in one pass, without echoing a whole hostile file.
const maxIssues = 50;

type InvalidTemplate = Extract<DesignRejection, { issues: unknown }>;

const issuesOf = (rejection: InvalidTemplate): FormDesignIssueDto[] =>
  rejection.error === 'invalid_template'
    ? [...rejection.issues]
    : rejection.issues.map(({ id, tag }) => ({
        type: 'syntax' as const,
        id,
        ...(tag === undefined ? {} : { path: tag }),
      }));

function problemOf(failure: InvalidTemplate | { ok: false; error: keyof typeof problems }) {
  if ('issues' in failure) {
    return new ProblemError(400, 'invalid_template', 'The tags of the design are not valid', {
      issues: issuesOf(failure).slice(0, maxIssues),
    });
  }
  const [status, code, detail] = problems[failure.error];
  return new ProblemError(status, code, detail);
}

const root = '/api/form-templates';

interface Options {
  formTemplates: FormTemplateRouteUseCases;
}

export const formTemplateRoutes: FastifyPluginAsyncZod<Options> = async (
  app,
  { formTemplates },
) => {
  app.get(
    root,
    {
      preValidation: app.requireCapability('platform:form_template:read'),
      schema: { response: { 200: formTemplateListSchema } },
    },
    async (request) => {
      const listed = await formTemplates.listFormTemplates({ actor: actorOf(request) });
      if (!listed.ok) throw problemOf(listed);
      return listed.value;
    },
  );

  app.get(
    `${root}/base/:code`,
    {
      preValidation: app.requireCapability('platform:form_template:read'),
      schema: { params: z.object({ code: z.string().regex(/^[A-Z0-9-]{1,20}$/) }) },
    },
    async (request, reply) => {
      const { code } = request.params;
      const base = await formTemplates.getBaseForm({ actor: actorOf(request), code });
      if (!base.ok) throw problemOf(base);
      return sendAttachment(reply, { name: code, format: 'docx', bytes: base.value });
    },
  );

  await app.register(designFileRoutes, { formTemplates });

  app.put(
    `${root}/versions/:versionId/annulment`,
    {
      preValidation: app.requireCapability('platform:form_template:annul'),
      schema: {
        params: z.object({ versionId: z.uuid() }),
        body: annulFormVersionRequestSchema,
        response: { 200: annulledFormVersionSchema },
      },
    },
    async (request) => {
      const annulled = await formTemplates.annulFormTemplateVersion({
        actor: actorOf(request),
        ...request.params,
        ...request.body,
        correlationId: request.id,
      });
      if (!annulled.ok) throw problemOf(annulled);
      return annulled.value;
    },
  );
};

const designFileRoutes: FastifyPluginAsyncZod<Options> = (app, { formTemplates }) => {
  binaryBodyParser(app, formDesignContentType, maxFormDesignBytes);

  app.post(
    `${root}/inspections`,
    {
      bodyLimit: maxFormDesignBytes,
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
      onRequest: app.requireCapability('platform:form_template:register'),
      schema: {
        querystring: inspectFormDesignQuerySchema,
        body: z.instanceof(Buffer),
        response: { 200: inspectedFormDesignSchema },
      },
    },
    async (request) => {
      const { fileName, ...query } = request.query;
      const inspected = await formTemplates.inspectFormDesign({
        actor: actorOf(request),
        ...query,
        sourceFile: fileName,
        design: request.body,
      });
      if (!inspected.ok) throw problemOf(inspected);
      return inspected.value;
    },
  );

  app.post(
    root,
    {
      bodyLimit: maxFormDesignBytes,
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      onRequest: app.requireCapability('platform:form_template:register'),
      schema: {
        headers: idempotencyHeaders,
        querystring: registerFormVersionQuerySchema,
        body: z.instanceof(Buffer),
        response: { 201: registeredFormVersionSchema },
      },
    },
    async (request, reply) => {
      const { fileName, ...query } = request.query;
      const versionId = await claimResourceId(
        formTemplates.claimIdempotencyKey,
        request,
        'platform:form_template:register',
        { ...request.query, sha256: createHash('sha256').update(request.body).digest('hex') },
      );
      const registered = await formTemplates.registerFormTemplateVersion({
        actor: actorOf(request),
        versionId,
        ...query,
        sourceFile: fileName,
        design: request.body,
        correlationId: request.id,
      });
      if (!registered.ok) throw problemOf(registered);
      return reply.code(201).send(registered.value);
    },
  );
  return Promise.resolve();
};
