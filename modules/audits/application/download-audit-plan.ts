import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { auditPlanForm } from '../domain/audit-plan-form.ts';
import { emptyAuditPlan, isPlanApproved } from '../domain/audit-plan.ts';
import type { AuditActor } from './actor.ts';
import { findVisibleAudit } from './audit-access.ts';
import { type AuditFormRequestDeps, formRequestOf } from './audit-form-request.ts';
import { auditPlanValues } from './audit-plan-document.ts';
import type {
  AuditAccessPolicy,
  AuditActivityLog,
  AuditFormFailure,
  AuditFormOutput,
  AuditForms,
  AuditRegulations,
  AuditTeamDirectory,
} from './ports.ts';

export interface DownloadAuditPlanInput {
  actor: AuditActor;
  auditId: string;
  output: AuditFormOutput;
  correlationId?: string;
}

// Whoever sees the audit may download its plan: it shows nothing they do not see on the screen.
// An approved one is delivered as it was kept (downloadPlanDocument), and without norms there is none. Pinning the version and leaving the trace come before
// delivering: if either fails, so does this.
export async function downloadAuditPlan(
  deps: AuditFormRequestDeps & {
    policy: AuditAccessPolicy;
    forms: AuditForms;
    team: AuditTeamDirectory;
    regulations: AuditRegulations;
    activityLog: AuditActivityLog;
    today: () => string;
  },
  input: DownloadAuditPlanInput,
): Promise<
  Result<
    Uint8Array,
    'forbidden' | 'not_found' | 'plan_approved' | 'regulations_required' | AuditFormFailure
  >
> {
  const { actor, auditId, output, correlationId } = input;
  const { entityId } = actor;
  if (!deps.policy.can(actor, 'audits:audit:read')) return err('forbidden');
  const audit = await findVisibleAudit(deps, actor, auditId);
  if (!audit) return err('not_found');
  if (isPlanApproved(audit.completedSteps)) return err('plan_approved');

  const chosen = await deps.audits.findSelection(entityId, auditId);
  if (chosen.length === 0) return err('regulations_required');

  const request = await formRequestOf(deps, entityId, audit, auditPlanForm.code);
  const values = auditPlanValues({
    participants: await deps.audits.listParticipants(entityId, auditId),
    team: await deps.team.listActive(entityId),
    chosen,
    available: await deps.regulations.listAvailable({ asOf: deps.today() }),
    content: (await deps.audits.findPlan(entityId, auditId))?.content ?? emptyAuditPlan,
  });
  const rendered = await deps.forms.render({ ...request, values, output });
  if (!rendered.ok) return rendered;

  const { bytes, form } = rendered.value;
  const versionId = form.source === 'official' ? form.versionId : null;
  if (versionId !== null && versionId !== request.pinnedVersionId) {
    await deps.audits.pinFormVersion(entityId, auditId, request.code, versionId);
  }
  await deps.activityLog.record({
    id: newId(),
    entityId,
    recordedBy: actor.userId,
    origin: 'user',
    action: 'audits:audit:plan_downloaded',
    subject: { type: 'audit', id: auditId },
    ...(versionId === null ? {} : { details: { formVersionId: versionId } }),
    ...(correlationId === undefined ? {} : { correlationId }),
  });
  return ok(bytes);
}
