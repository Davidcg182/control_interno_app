import { createHash } from 'node:crypto';
import type { ObjectStorage } from '@app/storage/object-storage';
import { describe, expect, it } from 'vitest';
import { createObjectStorageFormDesignStore } from './object-storage-form-design-store.ts';

const bytes = new TextEncoder().encode('docx bytes');
const design = {
  objectKey: 'entities/e/form-templates/v.docx',
  sha256: createHash('sha256').update(bytes).digest('hex'),
  sizeBytes: bytes.byteLength,
};

const storeWith = (stored: Uint8Array | null) =>
  createObjectStorageFormDesignStore({
    get: (key) => Promise.resolve(key === design.objectKey ? stored : null),
  } as ObjectStorage);

describe('createObjectStorageFormDesignStore', () => {
  it('gives the design that was registered', async () => {
    expect(await storeWith(bytes).get(design)).toEqual(bytes);
  });

  it.each([
    ['is missing', null],
    ['has other content', new TextEncoder().encode('another')],
  ])('throws when the object %s', async (_case, stored) => {
    await expect(storeWith(stored).get(design)).rejects.toThrow(design.objectKey);
  });
});
