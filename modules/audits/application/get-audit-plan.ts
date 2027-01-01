import { err, ok, type Result } from '@app/kernel/result';
import { canEditPlan } from '../domain/audit-participant.ts';
import { type AuditPlanContent, emptyAuditPlan, isPlanApproved } from '../domain/audit-plan.ts';
import type { AuditActor } from './actor.ts';
import { findVisibleAudit } from './audit-access.ts';
import type { AuditAccessPolicy, AuditRepository, AuditTeamDirectory } from './ports.ts';

export interface AuditPlanView {
  content: AuditPlanContent;
  // What a change has to send back; 0 while nobody has written the plan.
  revision: number;
  canEdit: boolean;
  // A disabled user has no name in the team.
  lastChange: { displayName: string | null; at: Date } | null;
}

export async function getAuditPlan(
  deps: { audits: AuditRepository; policy: AuditAccessPolicy; team: AuditTeamDirectory },
  input: { actor: AuditActor; auditId: string },
): Promise<Result<AuditPlanView, 'forbidden' | 'not_found'>> {
  const { actor, auditId } = input;
  if (!deps.policy.can(actor, 'audits:audit:read')) return err('forbidden');
  const audit = await findVisibleAudit(deps, actor, auditId);
  if (!audit) return err('not_found');
  const editAny = deps.policy.can(actor, 'audits:audit:update_all');
  const canEdit =
    deps.policy.can(actor, 'audits:audit:update') &&
    canEditPlan(audit.role, { editAny }) &&
    !isPlanApproved(audit.completedSteps);
  const plan = await deps.audits.findPlan(actor.entityId, auditId);
  if (!plan) return ok({ content: emptyAuditPlan, revision: 0, canEdit, lastChange: null });
  const author = (await deps.team.listActive(actor.entityId)).find(
    (m) => m.userId === plan.updatedBy,
  );
  return ok({
    content: plan.content,
    revision: plan.revision,
    canEdit,
    lastChange: { displayName: author?.displayName ?? null, at: plan.updatedAt },
  });
}
