import { describe, expect, it } from 'vitest';
import { newId } from './id.ts';

const uuidV7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const timestampOf = (id: string): number => parseInt(id.replaceAll('-', '').slice(0, 12), 16);

describe('newId', () => {
  const ids = Array.from({ length: 1000 }, () => newId());

  it('produces UUIDv7 strings (version 7, RFC 9562 variant)', () => {
    for (const id of ids) expect(id).toMatch(uuidV7);
  });

  it('never repeats', () => {
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('starts with the current Unix time in milliseconds, which never goes back', () => {
    const before = Date.now();
    const id = newId();
    const after = Date.now();

    expect(timestampOf(id)).toBeGreaterThanOrEqual(before);
    expect(timestampOf(id)).toBeLessThanOrEqual(after);
    const timestamps = ids.map(timestampOf);
    expect(timestamps).toEqual([...timestamps].sort((a, b) => a - b));
  });
});
