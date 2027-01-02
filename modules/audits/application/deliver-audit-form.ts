import { newId } from '@app/kernel/id';
import { ok, type Result } from '@app/kernel/result';
import type { AuditActor } from './actor.ts';
import { recordAuditEvent } from './record-audit-event.ts';
import type {
  AuditActivity,
  AuditActivityLog,
  AuditFormFailure,
  AuditFormOutput,
  AuditFormRequest,
  AuditForms,
  AuditFormValues,
  AuditRepository,
} from './ports.ts';

// Pinning the version and leaving the trace come before delivering: if either fails, so does this.
export async function deliverAuditForm(
  deps: { audits: AuditRepository; forms: AuditForms; activityLog: AuditActivityLog },
  document: {
    actor: AuditActor;
    auditId: string;
    request: AuditFormRequest;
    values: AuditFormValues;
    output: AuditFormOutput;
    action: AuditActivity['action'];
    correlationId: string | undefined;
  },
): Promise<Result<Uint8Array, AuditFormFailure>> {
  const { actor, auditId, request, values, output, action, correlationId } = document;
  const { entityId, userId } = actor;
  const rendered = await deps.forms.render({ ...request, values, output });
  if (!rendered.ok) return rendered;

  const { bytes, form } = rendered.value;
  const versionId = form.source === 'official' ? form.versionId : null;
  if (versionId !== null && versionId !== request.pinnedVersionId) {
    await deps.audits.pinFormVersion(entityId, auditId, request.code, versionId);
  }
  await recordAuditEvent(
    deps,
    {
      id: newId(),
      recordedBy: userId,
      action,
      ...(versionId === null ? {} : { details: { formVersionId: versionId } }),
    },
    { entityId, auditId, correlationId },
  );
  return ok(bytes);
}
