import { createHash } from 'node:crypto';
import type {
  annulEntityDocumentEvent,
  listEntityDocuments,
  registerEntityDocument,
  retireEntityDocument,
} from '@app/regulations/application';
import {
  annulEntityDocumentEventRequestSchema,
  annulledEntityDocumentEventSchema,
  type DocumentReadFailureDto,
  entityDocumentListSchema,
  maxEntityDocumentBytes,
  registeredEntityDocumentSchema,
  registerEntityDocumentQuerySchema,
  retiredEntityDocumentSchema,
  retireEntityDocumentRequestSchema,
} from '@app/regulations/contracts';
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

export interface EntityDocumentRouteUseCases {
  claimIdempotencyKey: ClaimIdempotencyKey;
  listEntityDocuments: UseCase<typeof listEntityDocuments>;
  registerEntityDocument: UseCase<typeof registerEntityDocument>;
  retireEntityDocument: UseCase<typeof retireEntityDocument>;
  annulEntityDocumentEvent: UseCase<typeof annulEntityDocumentEvent>;
}

const invalid = (detail: string) => [400, 'validation_failed', detail] as const;

const problems = {
  forbidden: [403, 'forbidden', 'You are not allowed to do this'],
  document_not_found: [404, 'not_found', 'No such document'],
  event_not_found: [404, 'not_found', 'No such version or retirement'],
  invalid_entity: invalid('The entity is not valid'),
  invalid_code: invalid('The code is not valid'),
  invalid_title: invalid('The title is not valid'),
  invalid_kind: invalid('The kind is not valid'),
  invalid_official_version: invalid('The official version is not valid'),
  invalid_effective_date: invalid('The effective date is not valid'),
  invalid_source_file: invalid('The file name is not valid'),
  invalid_note: invalid('The note is not valid'),
  invalid_retired_from: invalid('The retirement date is not valid'),
  invalid_retired_by: invalid('The signature is not valid'),
  unsupported_file_extension: [400, 'unsupported_file_extension', 'Only .pdf files are allowed'],
  no_sections: [400, 'no_sections', 'The document has no sections to search'],
  document_conflict: [409, 'document_conflict', 'The code has another title or kind'],
  effective_from_not_after_current: [
    409,
    'effective_from_not_after_current',
    'The date must be after the last version or retirement of the document',
  ],
  nothing_to_retire: [409, 'nothing_to_retire', 'The document has no version to retire'],
  already_retired: [409, 'already_retired', 'The document is already retired'],
  retired_from_not_after_current: [
    409,
    'retired_from_not_after_current',
    'The date must be after the last version of the document',
  ],
  not_latest: [409, 'not_latest', 'Only the last version or retirement can be annulled'],
  embedding_unavailable: [503, 'embedding_unavailable', 'The model did not answer'],
  // The head cannot do anything about the quota: the answer sends them to support, not the cause.
  embedding_quota_exhausted: [503, 'service_limit_reached', 'The document was not registered'],
  time_limit_exceeded: [503, 'time_limit_exceeded', 'The document took too long'],
} as const;

const problemOf = (error: keyof typeof problems) => {
  const [status, code, detail] = problems[error];
  return new ProblemError(status, code, detail);
};

function unreadable(failure: DocumentReadFailureDto | 'busy') {
  if (failure === 'busy') {
    return new ProblemError(503, 'reader_busy', 'Another file is being read');
  }
  return new ProblemError(400, 'document_unreadable', 'The file cannot be read', {
    reason: failure,
  });
}

// Below the 120 s a proxy waits, so the head gets an answer and not a cut connection.
const registrationTimeoutMs = 100_000;

const root = '/api/regulations/documents';

interface Options {
  documents: EntityDocumentRouteUseCases;
}

export const entityDocumentRoutes: FastifyPluginAsyncZod<Options> = async (app, { documents }) => {
  app.get(
    root,
    {
      preValidation: app.requireCapability('regulations:document:read'),
      schema: { response: { 200: entityDocumentListSchema } },
    },
    async (request) => {
      const listed = await documents.listEntityDocuments({ actor: actorOf(request) });
      if (!listed.ok) throw problemOf(listed.error);
      return { documents: listed.value };
    },
  );

  await app.register(documentFileRoute, { documents });

  app.post(
    `${root}/:code/retirements`,
    {
      preValidation: app.requireCapability('regulations:document:retire'),
      schema: {
        params: z.object({ code: z.string().min(1).max(40) }),
        headers: idempotencyHeaders,
        body: retireEntityDocumentRequestSchema,
        response: { 201: retiredEntityDocumentSchema },
      },
    },
    async (request, reply) => {
      const input = { ...request.params, ...request.body };
      const retired = await documents.retireEntityDocument({
        actor: actorOf(request),
        retirementId: await claimResourceId(
          documents.claimIdempotencyKey,
          request,
          'regulations:document:retire',
          input,
        ),
        ...input,
        correlationId: request.id,
      });
      if (!retired.ok) throw problemOf(retired.error);
      return reply.code(201).send(retired.value);
    },
  );

  for (const [path, type] of [
    ['versions', 'version'],
    ['retirements', 'retirement'],
  ] as const) {
    app.put(
      `${root}/${path}/:eventId/annulment`,
      {
        preValidation: app.requireCapability('regulations:document:annul'),
        schema: {
          params: z.object({ eventId: z.uuid() }),
          body: annulEntityDocumentEventRequestSchema,
          response: { 200: annulledEntityDocumentEventSchema },
        },
      },
      async (request) => {
        const annulled = await documents.annulEntityDocumentEvent({
          actor: actorOf(request),
          event: { type, id: request.params.eventId },
          note: request.body.note,
          correlationId: request.id,
        });
        if (!annulled.ok) throw problemOf(annulled.error);
        return annulled.value;
      },
    );
  }
};

const documentFileRoute: FastifyPluginAsyncZod<Options> = (app, { documents }) => {
  binaryBodyParser(app, 'application/pdf', maxEntityDocumentBytes);

  app.post(
    root,
    {
      bodyLimit: maxEntityDocumentBytes,
      // Each one reads a PDF and spends the embedding quota.
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      onRequest: app.requireCapability('regulations:document:register'),
      schema: {
        headers: idempotencyHeaders,
        querystring: registerEntityDocumentQuerySchema,
        body: z.instanceof(Buffer),
        response: { 201: registeredEntityDocumentSchema },
      },
    },
    async (request, reply) => {
      const { fileName, ...query } = request.query;
      const versionId = await claimResourceId(
        documents.claimIdempotencyKey,
        request,
        'regulations:document:register',
        { ...request.query, sha256: createHash('sha256').update(request.body).digest('hex') },
      );
      const registered = await documents.registerEntityDocument({
        actor: actorOf(request),
        versionId,
        ...query,
        sourceFile: fileName,
        bytes: request.body,
        signal: AbortSignal.timeout(registrationTimeoutMs),
        correlationId: request.id,
      });
      if (!registered.ok) {
        throw 'failure' in registered
          ? unreadable(registered.failure)
          : problemOf(registered.error);
      }
      return reply.code(201).send(registered.value);
    },
  );
  return Promise.resolve();
};
