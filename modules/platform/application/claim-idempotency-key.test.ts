import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { claimIdempotencyKey, type ClaimIdempotencyKeyInput } from './claim-idempotency-key.ts';
import { createInMemoryPlatform } from './testing/in-memory-platform.ts';

const sha256Of = (text: string) => text.repeat(64).slice(0, 64);

describe('claimIdempotencyKey', () => {
  const setup = () => {
    const platform = createInMemoryPlatform();
    const input: ClaimIdempotencyKeyInput = {
      entityId: newId(),
      userId: newId(),
      key: newId(),
      operation: 'audits:audit:create',
      requestHash: sha256Of('a'),
    };
    const claim = (overrides: Partial<ClaimIdempotencyKeyInput> = {}) =>
      claimIdempotencyKey({ keys: platform.idempotencyKeys }, { ...input, ...overrides });
    return { platform, claim };
  };

  it('reserves a new resource id the first time', async () => {
    const { platform, claim } = setup();

    const result = await claim();

    if (!result.ok) throw new Error(result.error);
    expect(result.value.resourceId).toMatch(/^[0-9a-f-]{36}$/);
    expect(platform.store.idempotencyKeys).toHaveLength(1);
  });

  it('returns the same resource id for the same key and request', async () => {
    const { platform, claim } = setup();

    const first = await claim();
    const second = await claim();

    expect(second).toEqual(first);
    expect(platform.store.idempotencyKeys).toHaveLength(1);
  });

  it.each([
    ['another request', { requestHash: sha256Of('b') }],
    ['another operation', { operation: 'audits:finding:create' }],
  ])('rejects the same key with %s', async (_case, overrides) => {
    const { platform, claim } = setup();
    await claim();

    expect(await claim(overrides)).toEqual({ ok: false, error: 'key_reused' });
    expect(platform.store.idempotencyKeys).toHaveLength(1);
  });

  it.each([
    ['another user', () => ({ userId: newId() })],
    ['another entity', () => ({ entityId: newId() })],
  ])('treats the same key of %s as independent', async (_case, overrides) => {
    const { claim } = setup();
    const first = await claim();

    const other = await claim({ ...overrides(), requestHash: sha256Of('b') });

    if (!first.ok || !other.ok) throw new Error('claim failed');
    expect(other.value.resourceId).not.toBe(first.value.resourceId);
  });

  it('throws a TypeError for a key that is not a UUID', async () => {
    const { claim } = setup();

    await expect(claim({ key: 'not-a-uuid' })).rejects.toThrow(TypeError);
  });
});
