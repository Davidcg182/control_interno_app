import { inject } from 'vitest';
import type { ObjectStorage } from '../src/object-storage.ts';
import { createS3ObjectStorage } from '../src/s3-object-storage.ts';

export const testObjectStorage = (timeoutMs = 5_000): ObjectStorage =>
  createS3ObjectStorage({ ...inject('objectStorage'), timeoutMs, forcePathStyle: true });
