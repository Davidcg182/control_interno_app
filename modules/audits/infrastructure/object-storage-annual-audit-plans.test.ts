import { createHash } from 'node:crypto';
import type { ObjectStorage } from '@app/storage/object-storage';
import { describe, expect, it } from 'vitest';
import { createObjectStorageAnnualAuditPlans } from './object-storage-annual-audit-plans.ts';

const bytes = new TextEncoder().encode('%PDF-1.7 plan anual');
const objectKey = 'entities/e/annual-plans/v.pdf';
const sha256 = createHash('sha256').update(bytes).digest('hex');

const storageOf = (objects: Map<string, Uint8Array>): ObjectStorage => ({
  put: (key, value) => Promise.resolve(void objects.set(key, value)),
  get: (key) => Promise.resolve(objects.get(key) ?? null),
  exists: (key) => Promise.resolve(objects.has(key)),
});

describe('createObjectStorageAnnualAuditPlans', () => {
  it('keeps the PDF under its entity, outside the audits, and gives it back', async () => {
    const objects = new Map<string, Uint8Array>();
    const files = createObjectStorageAnnualAuditPlans(storageOf(objects));

    const file = await files.put({ entityId: 'e', versionId: 'v' }, bytes);

    expect(file).toEqual({ objectKey, sha256, sizeBytes: bytes.byteLength });
    expect([...objects.keys()]).toEqual([objectKey]);
    expect(await files.get(file)).toEqual(bytes);
  });

  it.each([
    ['is missing', undefined],
    ['has other content', new TextEncoder().encode('another')],
  ])('throws when the file %s', async (_case, stored) => {
    const objects = new Map(stored ? [[objectKey, stored]] : []);
    const files = createObjectStorageAnnualAuditPlans(storageOf(objects));

    await expect(files.get({ objectKey, sha256 })).rejects.toThrow(objectKey);
  });
});
