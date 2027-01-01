import { createHash } from 'node:crypto';
import type { AuditPlanDocuments } from '../ports.ts';

export interface InMemoryPlanDocuments {
  documents: AuditPlanDocuments;
  objects: Map<string, Uint8Array>;
  failure: Error | undefined;
}

const sha256Of = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

// Like the storage: other bytes under the same key throw, and so does a file that changed.
export function createInMemoryPlanDocuments(): InMemoryPlanDocuments {
  const objects = new Map<string, Uint8Array>();
  const fake: InMemoryPlanDocuments = {
    objects,
    failure: undefined,
    documents: {
      put: ({ planId, documentId }, bytes) => {
        if (fake.failure) return Promise.reject(fake.failure);
        const objectKey = `${planId}/${documentId}.pdf`;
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
    },
  };
  return fake;
}
