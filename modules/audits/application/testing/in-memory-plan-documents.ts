import type { AuditPlanDocuments } from '../ports.ts';
import { createInMemoryObjects, type InMemoryObjects } from './in-memory-objects.ts';

export interface InMemoryPlanDocuments extends InMemoryObjects {
  documents: AuditPlanDocuments;
}

export function createInMemoryPlanDocuments(): InMemoryPlanDocuments {
  const fake = createInMemoryObjects();
  return Object.assign(fake, {
    documents: {
      put: ({ planId, documentId }, bytes) => fake.put(`${planId}/${documentId}.pdf`, bytes),
      get: (file) => fake.get(file),
    } satisfies AuditPlanDocuments,
  });
}
