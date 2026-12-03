import type { IdempotencyKeyStore } from './ports.ts';

export const idempotencyKeyMaxAgeMs = 24 * 60 * 60_000;

export const purgeIdempotencyKeys = (deps: { keys: IdempotencyKeyStore }): Promise<number> =>
  deps.keys.purgeOlderThan(idempotencyKeyMaxAgeMs);
