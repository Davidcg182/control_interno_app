import { createHash } from 'node:crypto';

const sha256Of = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export interface InMemoryObjects {
  objects: Map<string, Uint8Array>;
  failure: Error | undefined;
  put(
    objectKey: string,
    bytes: Uint8Array,
  ): Promise<{ objectKey: string; sha256: string; sizeBytes: number }>;
  get(file: { objectKey: string; sha256: string }): Promise<Uint8Array>;
}

// Like the storage: other bytes under the same key throw, and so does a file that changed.
export function createInMemoryObjects(): InMemoryObjects {
  const objects = new Map<string, Uint8Array>();
  const fake: InMemoryObjects = {
    objects,
    failure: undefined,
    put: (objectKey, bytes) => {
      if (fake.failure) return Promise.reject(fake.failure);
      const sha256 = sha256Of(bytes);
      const kept = objects.get(objectKey);
      if (kept && sha256Of(kept) !== sha256) {
        return Promise.reject(new Error(`Object ${objectKey} exists with other content`));
      }
      objects.set(objectKey, bytes);
      return Promise.resolve({ objectKey, sha256, sizeBytes: bytes.byteLength });
    },
    get: ({ objectKey, sha256 }) => {
      const kept = objects.get(objectKey);
      return kept && sha256Of(kept) === sha256
        ? Promise.resolve(kept)
        : Promise.reject(new Error(`Object ${objectKey} is missing or is not the one kept`));
    },
  };
  return fake;
}
