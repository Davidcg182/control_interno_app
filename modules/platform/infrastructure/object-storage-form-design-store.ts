import { createHash } from 'node:crypto';
import type { ObjectStorage } from '@app/storage/object-storage';
import type { FormDesignStore } from '../application/index.ts';

export const createObjectStorageFormDesignStore = (storage: ObjectStorage): FormDesignStore => ({
  put: (objectKey, bytes) => storage.put(objectKey, bytes),
  get: async ({ objectKey, sha256 }) => {
    const bytes = await storage.get(objectKey);
    if (!bytes) throw new Error(`Design ${objectKey} is missing`);
    if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
      throw new Error(`Design ${objectKey} is not the one that was registered`);
    }
    return bytes;
  },
});
