import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { IdempotencyKey, type IdempotencyKeyProps } from '../domain/idempotency-key.ts';
import type { IdempotencyKeyStore } from './ports.ts';

export type ClaimIdempotencyKeyInput = Omit<IdempotencyKeyProps, 'resourceId'>;

export async function claimIdempotencyKey(
  deps: { keys: IdempotencyKeyStore },
  input: ClaimIdempotencyKeyInput,
): Promise<Result<{ resourceId: string }, 'key_reused'>> {
  const stored = await deps.keys.claim(IdempotencyKey.claim({ ...input, resourceId: newId() }));
  if (!stored.matches(input)) return err('key_reused');
  return ok({ resourceId: stored.resourceId });
}
