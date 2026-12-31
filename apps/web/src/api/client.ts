import { z } from 'zod';

// Loose: some problems carry extension members (RFC 9457) the caller reads by name.
const problemSchema = z.looseObject({ code: z.string() });

/** A failed API call (RFC 9457 body): the web decides by `status` and `code`, never by text. */
export class ApiProblem extends Error {
  readonly status: number;
  readonly code: string;
  readonly correlationId: string | null;

  readonly extensions: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    correlationId: string | null,
    extensions: Record<string, unknown> = {},
  ) {
    super(`API responded ${String(status)} ${code}`);
    this.name = 'ApiProblem';
    this.status = status;
    this.code = code;
    this.correlationId = correlationId;
    this.extensions = extensions;
  }
}

export const isUnauthorized = (error: unknown): boolean =>
  error instanceof ApiProblem && error.status === 401;

interface RequestOptions {
  // A File travels as it is, with its own type; anything else, as JSON.
  body?: unknown;
  headers?: Record<string, string>;
}

async function request<T>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  schema: z.ZodType<T>,
  options: RequestOptions = {},
) {
  const { body: sent } = options;
  const content =
    sent instanceof File
      ? { type: sent.type, body: sent }
      : sent !== undefined && { type: 'application/json', body: JSON.stringify(sent) };
  const response = await fetch(new URL(path, window.location.origin), {
    method,
    credentials: 'same-origin',
    headers: { ...(content ? { 'content-type': content.type } : {}), ...options.headers },
    ...(content ? { body: content.body } : {}),
  });
  const correlationId = response.headers.get('x-correlation-id');
  const body: unknown = response.status === 204 ? undefined : await response.json();
  if (!response.ok) {
    const problem = problemSchema.safeParse(body);
    const code = problem.data?.code ?? 'unknown';
    throw new ApiProblem(response.status, code, correlationId, problem.data);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ApiProblem(response.status, 'invalid_response', correlationId);
  return parsed.data;
}

export const getJson = <T>(path: string, schema: z.ZodType<T>) => request('GET', path, schema);

// Also sends a File: what is JSON is the answer.
export const postJson = <T>(path: string, schema: z.ZodType<T>, options?: RequestOptions) =>
  request('POST', path, schema, options);

export const putJson = <T>(path: string, schema: z.ZodType<T>, options?: RequestOptions) =>
  request('PUT', path, schema, options);

export const patchJson = <T>(path: string, schema: z.ZodType<T>, options?: RequestOptions) =>
  request('PATCH', path, schema, options);

export const deleteResource = (path: string) => request('DELETE', path, z.undefined());
