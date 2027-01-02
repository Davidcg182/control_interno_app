import {
  type AnnualPlanVersion,
  checkAnnualPlanAnnulment,
  nextVersionOf,
} from '../../domain/annual-audit-plan.ts';
import type { AnnualAuditPlanFiles, AnnualAuditPlanRepository } from '../ports.ts';
import { createInMemoryObjects, type InMemoryObjects } from './in-memory-objects.ts';

export interface InMemoryAnnualAuditPlans {
  store: { versions: { entityId: string; plan: AnnualPlanVersion }[] };
  annualPlans: AnnualAuditPlanRepository;
  annualPlanFiles: AnnualAuditPlanFiles;
  kept: InMemoryObjects;
}

// Like the adapter: scoped to the entity, numbered by year, and an annulment is checked again when
// it is written.
export function createInMemoryAnnualAuditPlans(
  now: () => Date = () => new Date(),
): InMemoryAnnualAuditPlans {
  const store: InMemoryAnnualAuditPlans['store'] = { versions: [] };
  const kept = createInMemoryObjects();
  const ofEntity = (entityId: string) =>
    store.versions.filter((v) => v.entityId === entityId).map((v) => v.plan);
  const yearOf = (entityId: string, year: number) =>
    ofEntity(entityId).filter((v) => v.year === year);
  return {
    store,
    kept,
    annualPlans: {
      list: (entityId) => Promise.resolve(ofEntity(entityId)),
      find: (entityId, versionId) =>
        Promise.resolve(ofEntity(entityId).find((v) => v.id === versionId) ?? null),
      save: (entityId, version) => {
        if (!store.versions.some((v) => v.plan.id === version.id)) {
          const number = nextVersionOf(yearOf(entityId, version.year));
          const plan = { ...version, version: number, uploadedAt: now(), annulment: null };
          store.versions.push({ entityId, plan });
        }
        return Promise.resolve();
      },
      saveAnnulment: (entityId, annulment) => {
        const row = store.versions.find(
          (v) => v.entityId === entityId && v.plan.id === annulment.versionId,
        );
        if (!row) return Promise.resolve(false);
        const checked = checkAnnualPlanAnnulment(yearOf(entityId, row.plan.year), annulment);
        if (!checked.ok || checked.value.status === 'repeated') return Promise.resolve(false);
        row.plan = { ...row.plan, annulment: { ...checked.value.annulment, annulledAt: now() } };
        return Promise.resolve(true);
      },
    },
    annualPlanFiles: {
      put: ({ entityId, versionId }, bytes) => kept.put(`${entityId}/${versionId}.pdf`, bytes),
      get: (file) => kept.get(file),
    },
  };
}
