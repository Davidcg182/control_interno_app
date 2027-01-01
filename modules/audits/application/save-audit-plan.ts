import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { canEditPlan } from '../domain/audit-participant.ts';
import { type AuditPlanContent, changeAuditPlan, type PlanRefusal } from '../domain/audit-plan.ts';
import type { AuditActor } from './actor.ts';
import { findVisibleAudit } from './audit-access.ts';
import type { AuditAccessPolicy, AuditActivityLog, AuditRepository } from './ports.ts';

export interface SaveAuditPlanInput {
  actor: AuditActor;
  auditId: string;
  // The one that was read before writing.
  revision: number;
  content: AuditPlanContent;
  correlationId?: string;
}

export type SaveAuditPlanResult =
  | Result<{ changed: boolean }, 'forbidden' | 'not_found' | PlanRefusal>
  | { ok: false; error: 'dates_out_of_order'; fields: string[] };

// The plan is kept incomplete on purpose: what it must have is asked when it is approved.
export async function saveAuditPlan(
  deps: { audits: AuditRepository; activityLog: AuditActivityLog; policy: AuditAccessPolicy },
  input: SaveAuditPlanInput,
): Promise<SaveAuditPlanResult> {
  const { actor, auditId, revision, content, correlationId } = input;
  const { entityId, userId } = actor;
  if (!deps.policy.can(actor, 'audits:audit:update')) return err('forbidden');
  const audit = await findVisibleAudit(deps, actor, auditId);
  if (!audit) return err('not_found');
  const editAny = deps.policy.can(actor, 'audits:audit:update_all');
  if (!canEditPlan(audit.role, { editAny })) return err('forbidden');
  const saved = await deps.audits.updatePlan(
    entityId,
    auditId,
    { planId: newId(), changeId: newId(), userId },
    ({ plan, ...state }) => changeAuditPlan(plan, { revision, content }, state),
  );
  if (!saved.ok) return saved;
  const { changed, plan } = saved.value;
  // Also without a change: if the log failed the last time, this is the retry that completes it.
  if (plan) {
    await deps.activityLog.record({
      id: plan.lastChangeId,
      entityId,
      recordedBy: plan.updatedBy,
      origin: 'user',
      action: 'audits:audit:plan_updated',
      subject: { type: 'audit', id: auditId },
      details: { planId: plan.id },
      ...(correlationId === undefined ? {} : { correlationId }),
    });
  }
  return ok({ changed });
}
