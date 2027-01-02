import { ok, type Result } from '@app/kernel/result';
import { type NewVersionRefusal, startNewVersion } from '../domain/plan-approval.ts';
import type { AuditActor } from './actor.ts';
import { findAuditToPlan } from './audit-access.ts';
import type { AuditAccessPolicy, AuditActivityLog, AuditRepository } from './ports.ts';
import { recordAuditEvent } from './record-audit-event.ts';

// An approved plan never changes: a new version starts as a copy of it, and the approved one is
// annulled, with its reason and its documents. The later steps wait for the new approval.
export async function startPlanVersion(
  deps: { audits: AuditRepository; activityLog: AuditActivityLog; policy: AuditAccessPolicy },
  input: {
    actor: AuditActor;
    auditId: string;
    // Of the new version, and the same one in every attempt of a request.
    planId: string;
    reason: string;
    correlationId?: string;
  },
): Promise<Result<undefined, 'forbidden' | 'not_found' | NewVersionRefusal>> {
  const { actor, auditId, planId, reason, correlationId } = input;
  const { entityId, userId } = actor;
  const audit = await findAuditToPlan(deps, actor, auditId);
  if (!audit.ok) return audit;

  const versions = await deps.audits.findPlanVersions(entityId, auditId);
  const repeated = versions.findIndex((v) => v.id === planId);
  const annulled = repeated === -1 ? undefined : versions[repeated + 1];
  let previousPlanId = annulled?.id;
  if (previousPlanId === undefined) {
    const started = await deps.audits.startPlanVersion(
      entityId,
      auditId,
      { planId, userId },
      (completedSteps) => startNewVersion(completedSteps, reason),
    );
    if (!started.ok) return started;
    previousPlanId = started.value.previousPlanId;
  }
  await recordAuditEvent(
    deps,
    {
      id: planId,
      recordedBy: annulled?.annulment?.annulledBy ?? userId,
      action: 'audits:plan:version_started',
      details: { planId, previousPlanId },
    },
    { entityId, auditId, correlationId },
  );
  return ok(undefined);
}
