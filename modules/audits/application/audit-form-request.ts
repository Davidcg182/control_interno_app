import type { AuditFormRequest, AuditRecord, AuditRepository } from './ports.ts';

export interface AuditFormRequestDeps {
  audits: AuditRepository;
  // The calendar day of an instant where the entities are.
  dayOf: (instant: Date) => string;
}

export const formRequestOf = async (
  deps: AuditFormRequestDeps,
  entityId: string,
  audit: AuditRecord,
  code: string,
): Promise<AuditFormRequest> => ({
  entityId,
  code,
  pinnedVersionId: await deps.audits.findFormVersion(entityId, audit.id, code),
  createdOn: deps.dayOf(audit.createdAt),
});
