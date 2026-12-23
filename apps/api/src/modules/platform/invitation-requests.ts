import { createHash } from 'node:crypto';
import type { claimIdempotencyKey } from '@app/platform/application';
import { idempotencyKeyHeader } from '@app/platform/contracts';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ProblemError } from '../../plugins/problem-details.ts';
import { actorOf } from '../../plugins/session.ts';

// What the routes that invite share, whether a head of control or the operator calls them.
export type UseCase<T> = T extends (deps: never, input: infer I) => infer O
  ? (input: I) => O
  : never;

export type ClaimIdempotencyKey = UseCase<typeof claimIdempotencyKey>;

export const inviteRateLimit = { max: 10, timeWindow: '1 minute' };

export const idempotencyHeaders = z.looseObject({ [idempotencyKeyHeader]: z.uuid() });

// The id a retry of the same request reuses, so it creates nothing twice and sends no second email.
export async function claimResourceId(
  claim: ClaimIdempotencyKey,
  request: FastifyRequest,
  operation: string,
  input: unknown,
): Promise<string> {
  const actor = actorOf(request);
  const claimed = await claim({
    entityId: actor.entityId,
    userId: actor.userId,
    key: idempotencyHeaders.parse(request.headers)[idempotencyKeyHeader],
    operation,
    requestHash: createHash('sha256').update(JSON.stringify(input)).digest('hex'),
  });
  if (claimed.ok) return claimed.value.resourceId;
  throw new ProblemError(
    422,
    'idempotency_key_reused',
    'This Idempotency-Key was already used for another request',
  );
}

// Declared exception to D0-6: the holder exists elsewhere, but the entity is never named.
export const emailAlreadyRegistered = (registeredSince: Date) =>
  new ProblemError(409, 'email_already_registered', 'This email is already registered', {
    registeredSince: registeredSince.toISOString(),
  });
