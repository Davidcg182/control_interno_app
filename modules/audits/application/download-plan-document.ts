import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import type { AuditActor } from './actor.ts';
import { findVisibleAudit } from './audit-access.ts';
import type {
  AuditAccessPolicy,
  AuditActivityLog,
  AuditPlanDocuments,
  AuditRepository,
} from './ports.ts';
import { recordAuditEvent } from './record-audit-event.ts';

// The bytes that were kept, also of an annulled version, for whoever sees the audit.
export async function downloadPlanDocument(
  deps: {
    audits: AuditRepository;
    activityLog: AuditActivityLog;
    policy: AuditAccessPolicy;
    planDocuments: AuditPlanDocuments;
  },
  input: { actor: AuditActor; auditId: string; documentId: string; correlationId?: string },
): Promise<Result<Uint8Array, 'forbidden' | 'not_found'>> {
  const { actor, auditId, documentId, correlationId } = input;
  const { entityId, userId } = actor;
  if (!deps.policy.can(actor, 'audits:audit:read')) return err('forbidden');
  if (!(await findVisibleAudit(deps, actor, auditId))) return err('not_found');
  const versions = await deps.audits.findPlanVersions(entityId, auditId);
  const version = versions.find((v) => v.documents.some((d) => d.id === documentId));
  const document = version?.documents.find((d) => d.id === documentId);
  if (!version || !document) return err('not_found');
  const bytes = await deps.planDocuments.get(document);
  await recordAuditEvent(
    deps,
    {
      id: newId(),
      recordedBy: userId,
      action: 'audits:audit:plan_downloaded',
      details: { planId: version.id, documentId },
    },
    { entityId, auditId, correlationId },
  );
  return ok(bytes);
}
