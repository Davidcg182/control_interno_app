import { describe, expect, it, vi } from 'vitest';
import { type Database, withEntityContext } from './client.ts';

describe('withEntityContext', () => {
  it.each([
    ['an empty string', ''],
    ['a non-uuid', 'not-a-uuid'],
    ['a uuid with trailing characters', '0b9e6a52-6f3c-4d2e-9d8a-2f1c3b4a5d6e; reset role'],
  ])('rejects %s without opening a transaction', async (_case, entityId) => {
    const transaction = vi.fn();
    const db = { transaction } as unknown as Database;

    await expect(withEntityContext(db, entityId, () => Promise.resolve())).rejects.toThrow(
      /entity id/i,
    );
    expect(transaction).not.toHaveBeenCalled();
  });
});
