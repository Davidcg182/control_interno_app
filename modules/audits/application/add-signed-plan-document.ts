import { err, ok, type Result } from '@app/kernel/result';
import type { AuditActor } from './actor.ts';
import { findAuditToPlan } from './audit-access.ts';
import type {
  AuditAccessPolicy,
  AuditActivityLog,
  AuditPlanDocuments,
  AuditRepository,
  PlanVersionRecord,
} from './ports.ts';
import { recordPlanEvent } from './record-plan-event.ts';

export const maxSignedDocumentBytes = 20 * 1024 * 1024;

const isPdf = (bytes: Uint8Array) =>
  new TextDecoder('latin1').decode(bytes.subarray(0, 5)) === '%PDF-';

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
    if (!isPdf(bytes)) return err('not_a_pdf');
    if (bytes.byteLength > maxSignedDocumentBytes) return err('too_large');
    const file = await deps.planDocuments.put({ entityId, auditId, planId, documentId }, bytes);
    const added = await deps.audits.addSignedDocument(
      entityId,
      auditId,
      { ...file, id: documentId, planId, addedBy: userId },
      checkVersion,
    );
    if (!added.ok) return added;
  }
  await recordPlanEvent(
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
