import type { ObjectStorage } from '@app/storage/object-storage';
import type { AuditPlanDocuments } from '../application/index.ts';
import { verifiedObjects } from './verified-objects.ts';

// The form of the key is what will tell apart the files no row names: it does not change.
// Why: docs/diseno/033-F1-08-aprobacion-firma.md.
export const createObjectStoragePlanDocuments = (storage: ObjectStorage): AuditPlanDocuments => {
  const objects = verifiedObjects(storage);
  return {
    put: ({ entityId, auditId, planId, documentId }, bytes) =>
      objects.put(
        `entities/${entityId}/audits/${auditId}/plans/${planId}/${documentId}.pdf`,
        bytes,
      ),
    get: objects.get,
  };
};
