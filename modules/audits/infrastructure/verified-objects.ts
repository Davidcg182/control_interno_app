import { createHash } from 'node:crypto';
import type { ObjectStorage } from '@app/storage/object-storage';

const sha256Of = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

// The row keeps the hash, so a file that is not the one it names is never handed over.
export const verifiedObjects = (storage: ObjectStorage) => ({
  put: async (objectKey: string, bytes: Uint8Array) => {
    await storage.put(objectKey, bytes);
    return { objectKey, sha256: sha256Of(bytes), sizeBytes: bytes.byteLength };
  },
  get: async ({ objectKey, sha256 }: { objectKey: string; sha256: string }) => {
    const bytes = await storage.get(objectKey);
    if (!bytes) throw new Error(`Document ${objectKey} is missing`);
    if (sha256Of(bytes) !== sha256) {
      throw new Error(`Document ${objectKey} is not the one that was kept`);
    }
    return bytes;
  },
});
