import type { ObjectStorage } from '@app/storage/object-storage';
import type { AnnualAuditPlanFiles } from '../application/index.ts';
import { verifiedObjects } from './verified-objects.ts';

export const createObjectStorageAnnualAuditPlans = (
  storage: ObjectStorage,
): AnnualAuditPlanFiles => {
  const objects = verifiedObjects(storage);
  return {
    put: ({ entityId, versionId }, bytes) =>
      objects.put(`entities/${entityId}/annual-plans/${versionId}.pdf`, bytes),
    get: objects.get,
  };
};
