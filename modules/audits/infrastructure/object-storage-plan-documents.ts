import { createHash } from 'node:crypto';
import type { ObjectStorage } from '@app/storage/object-storage';
import type { AuditPlanDocuments } from '../application/index.ts';

const sha256Of = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

// The form of the key is what will tell apart the files no row names: it does not change.
// Why: docs/diseno/033-F1-08-aprobacion-firma.md.
export const createObjectStoragePlanDocuments = (storage: ObjectStorage): AuditPlanDocuments => ({
  put: async ({ entityId, auditId, planId, documentId }, bytes) => {
    const objectKey = `entities/${entityId}/audits/${auditId}/plans/${planId}/${documentId}.pdf`;
    await storage.put(objectKey, bytes);
    return { objectKey, sha256: sha256Of(bytes), sizeBytes: bytes.byteLength };
  },
  get: async ({ objectKey, sha256 }) => {
    const bytes = await storage.get(objectKey);
    if (!bytes) throw new Error(`Document ${objectKey} is missing`);
    if (sha256Of(bytes) !== sha256) {
      throw new Error(`Document ${objectKey} is not the one that was kept`);
    }
    return bytes;
  },
});
