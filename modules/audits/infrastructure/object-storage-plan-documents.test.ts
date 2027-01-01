import { createHash } from 'node:crypto';
import type { ObjectStorage } from '@app/storage/object-storage';
import { describe, expect, it } from 'vitest';
import { createObjectStoragePlanDocuments } from './object-storage-plan-documents.ts';

const bytes = new TextEncoder().encode('%PDF-1.7 plan');
const document = { entityId: 'e', auditId: 'a', planId: 'p', documentId: 'd' };
const objectKey = 'entities/e/audits/a/plans/p/d.pdf';

const storageOf = (objects: Map<string, Uint8Array>): ObjectStorage => ({
  put: (key, value) => Promise.resolve(void objects.set(key, value)),
  get: (key) => Promise.resolve(objects.get(key) ?? null),
  exists: (key) => Promise.resolve(objects.has(key)),
});

describe('createObjectStoragePlanDocuments', () => {
  it('keeps a PDF under its entity, audit and plan, and gives it back', async () => {
    const objects = new Map<string, Uint8Array>();
    const documents = createObjectStoragePlanDocuments(storageOf(objects));

    const file = await documents.put(document, bytes);

    expect(file).toEqual({
      objectKey,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      sizeBytes: bytes.byteLength,
    });
    expect([...objects.keys()]).toEqual([objectKey]);
    expect(await documents.get(file)).toEqual(bytes);
  });

  it.each([
    ['is missing', undefined],
    ['has other content', new TextEncoder().encode('another')],
  ])('throws when the file %s', async (_case, stored) => {
    const objects = new Map(stored ? [[objectKey, stored]] : []);
    const documents = createObjectStoragePlanDocuments(storageOf(objects));
    const sha256 = createHash('sha256').update(bytes).digest('hex');

    await expect(documents.get({ objectKey, sha256 })).rejects.toThrow(objectKey);
  });
});
