import type { ObjectStorage } from '@app/storage/object-storage';
import type { RawSourceStore } from '../application/index.ts';

export const createObjectStorageRawSourceStore = (storage: ObjectStorage): RawSourceStore => ({
  put: (key, bytes) => storage.put(key, bytes),
  get: (key) => storage.get(key),
});
