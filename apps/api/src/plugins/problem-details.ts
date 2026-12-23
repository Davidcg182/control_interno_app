import { STATUS_CODES } from 'node:http';
import type { FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';

// Thrown by routes and hooks for an expected failure; `code` is stable for the web to branch on.
export class ProblemError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly detail: string | undefined;
  // RFC 9457 extension members, such as the codes a request was refused for.
  readonly extensions: Record<string, unknown>;

  constructor(
    statusCode: number,
    code: string,
    detail?: string,
    extensions: Record<string, unknown> = {},
  ) {
    super(detail ?? code);
    this.statusCode = statusCode;
    this.code = code;
    this.detail = detail;
    this.extensions = extensions;
  }
}

interface Problem {
  status: number;
  code: string;
  detail?: string | undefined;
  errors?: { field: string; message: string | undefined }[];
  extensions?: Record<string, unknown>;
}

// RFC 9457. A 5xx never carries a detail: messages of unexpected errors may hold internals.
function sendProblem(request: FastifyRequest, reply: FastifyReply, problem: Problem) {
  const { status, detail, extensions, ...rest } = problem;
  return reply
    .code(status)
    .type('application/problem+json')
    .send({
      type: 'about:blank',
      title: STATUS_CODES[status] ?? 'Error',
      status,
      ...(status < 500 && detail !== undefined ? { detail } : {}),
      ...extensions,
      ...rest,
      correlationId: request.id,
    });
}

const statusOf = (error: unknown): number => {
  const status =
    typeof error === 'object' && error !== null && 'statusCode' in error ? error.statusCode : 500;
  return typeof status === 'number' && status >= 400 && status < 600 ? status : 500;
};

// What Fastify itself refuses while reading a body.
const codeOf: Record<number, string> = {
  413: 'payload_too_large',
  415: 'unsupported_media_type',
};

export const problemDetails = fp(
  (fastify) => {
    fastify.setErrorHandler((error, request, reply) => {
      if (hasZodFastifySchemaValidationErrors(error)) {
        return sendProblem(request, reply, {
          status: 400,
          code: 'validation_failed',
          detail: 'The request does not match the expected schema',
          errors: error.validation.map((issue) => ({
            field: `${error.validationContext ?? 'request'}${issue.instancePath.replaceAll('/', '.')}`,
            message: issue.message,
          })),
        });
      }
      if (error instanceof ProblemError) {
        const { statusCode: status, code, detail, extensions } = error;
        return sendProblem(request, reply, { status, code, detail, extensions });
      }
      const status = statusOf(error);
      if (status >= 500) {
        request.log.error({ err: error }, 'Unhandled error');
        return sendProblem(request, reply, { status, code: 'internal_error' });
      }
      return sendProblem(request, reply, {
        status,
        code: codeOf[status] ?? 'bad_request',
        detail: error instanceof Error ? error.message : undefined,
      });
    });

    fastify.setNotFoundHandler({ preHandler: fastify.rateLimit() }, (request, reply) =>
      sendProblem(request, reply, { status: 404, code: 'not_found', detail: 'No such route' }),
    );
  },
  { name: 'problem-details', dependencies: ['@fastify/rate-limit'] },
);
