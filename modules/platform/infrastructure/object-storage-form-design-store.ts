import type { ObjectStorage } from '@app/storage/object-storage';
import type { FormDesignStore } from '../application/index.ts';

export const createObjectStorageFormDesignStore = (storage: ObjectStorage): FormDesignStore => ({
  put: (objectKey, bytes) => storage.put(objectKey, bytes),
});
