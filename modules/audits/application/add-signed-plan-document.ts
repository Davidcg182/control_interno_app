import { err, ok, type Result } from '@app/kernel/result';
import type { AuditActor } from './actor.ts';
import { findAuditToPlan } from './audit-access.ts';
import { checkPdf } from './pdf-file.ts';
import type {
  AuditAccessPolicy,
  AuditActivityLog,
  AuditPlanDocuments,
  AuditRepository,
  PlanVersionRecord,
} from './ports.ts';
import { recordAuditEvent } from './record-audit-event.ts';

const checkVersion = (
  version: PlanVersionRecord | undefined,
): Result<undefined, 'not_found' | 'plan_annulled' | 'plan_not_approved'> => {
  if (!version) return err('not_found');
  if (version.annulment) return err('plan_annulled');
  return version.approval ? ok(undefined) : err('plan_not_approved');
};

// Nobody opens the file: whether it is signed, and whether it is this plan, is answered by who
// uploads it. Another one corrects it; the earlier ones are kept.
export async function addSignedPlanDocument(
  deps: {
    audits: AuditRepository;
    activityLog: AuditActivityLog;
    policy: AuditAccessPolicy;
    planDocuments: AuditPlanDocuments;
  },
  input: {
    actor: AuditActor;
    auditId: string;
    planId: string;
    // The same one in every attempt of a request.
    documentId: string;
    bytes: Uint8Array;
    correlationId?: string;
  },
): Promise<
  Result<
    undefined,
    'forbidden' | 'not_found' | 'not_a_pdf' | 'too_large' | 'plan_annulled' | 'plan_not_approved'
  >
> {
  const { actor, auditId, planId, documentId, bytes, correlationId } = input;
  const { entityId, userId } = actor;
  const audit = await findAuditToPlan(deps, actor, auditId);
  if (!audit.ok) return audit;
  const version = (await deps.audits.findPlanVersions(entityId, auditId)).find(
    (v) => v.id === planId,
  );
  const kept = version?.documents.find((d) => d.id === documentId);
  if (!kept) {
    const allowed = checkVersion(version);
    if (!allowed.ok) return allowed;
    const pdf = checkPdf(bytes);
    if (!pdf.ok) return pdf;
    const file = await deps.planDocuments.put({ entityId, auditId, planId, documentId }, bytes);
    const added = await deps.audits.addSignedDocument(
      entityId,
      auditId,
      { ...file, id: documentId, planId, addedBy: userId },
      checkVersion,
    );
    if (!added.ok) return added;
  }
  await recordAuditEvent(
    deps,
    {
      id: documentId,
      recordedBy: kept?.addedBy ?? userId,
      action: 'audits:plan:signed_document_added',
      details: { planId, documentId },
    },
    { entityId, auditId, correlationId },
  );
  return ok(undefined);
}
