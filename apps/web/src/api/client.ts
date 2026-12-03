import { z } from 'zod';

const problemSchema = z.object({ code: z.string() });

/** A failed API call (RFC 9457 body): the web decides by `status` and `code`, never by text. */
export class ApiProblem extends Error {
  readonly status: number;
  readonly code: string;
  readonly correlationId: string | null;

  constructor(status: number, code: string, correlationId: string | null) {
    super(`API responded ${String(status)} ${code}`);
    this.name = 'ApiProblem';
    this.status = status;
    this.code = code;
    this.correlationId = correlationId;
  }
}

export const isUnauthorized = (error: unknown): boolean =>
  error instanceof ApiProblem && error.status === 401;

async function request<T>(method: 'GET' | 'POST', path: string, schema: z.ZodType<T>) {
  const response = await fetch(new URL(path, window.location.origin), {
    method,
    credentials: 'same-origin',
  });
  const correlationId = response.headers.get('x-correlation-id');
  const body: unknown = await response.json();
  if (!response.ok) {
    const problem = problemSchema.safeParse(body);
    throw new ApiProblem(response.status, problem.data?.code ?? 'unknown', correlationId);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ApiProblem(response.status, 'invalid_response', correlationId);
  return parsed.data;
}

export const getJson = <T>(path: string, schema: z.ZodType<T>) => request('GET', path, schema);

export const postJson = <T>(path: string, schema: z.ZodType<T>) => request('POST', path, schema);
