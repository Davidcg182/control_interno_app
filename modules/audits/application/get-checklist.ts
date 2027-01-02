import { err, ok, type Result } from '@app/kernel/result';
import { isPlanApproved, type PlanCriterion } from '../domain/audit-plan.ts';
import type { AuditStepStatus } from '../domain/audit-steps.ts';
import { type ChecklistItem, checklistStatusOf, isInPlan } from '../domain/checklist.ts';
import type { AuditActor } from './actor.ts';
import { findVisibleAudit, mayEditChecklist } from './audit-access.ts';
import type {
  AuditAccessPolicy,
  AuditRepository,
  AuditTeamDirectory,
  ChecklistRepository,
} from './ports.ts';

export interface ChecklistItemView extends ChecklistItem {
  // null: it has no criterion, or there is no approved plan to compare it with.
  criterionInPlan: boolean | null;
  // A disabled user has no name in the team.
  lastChange: { displayName: string | null; at: Date };
}

export interface ChecklistView {
  // locked: the plan is not approved. With questions in it, the checklist is paused.
  status: AuditStepStatus;
  canEdit: boolean;
  // The ones a question can take: none until the plan is approved.
  criteria: PlanCriterion[];
  // By phase and in the order of each.
  items: ChecklistItemView[];
}

export async function getChecklist(
  deps: {
    audits: AuditRepository;
    checklists: ChecklistRepository;
    policy: AuditAccessPolicy;
    team: AuditTeamDirectory;
  },
  input: { actor: AuditActor; auditId: string },
): Promise<Result<ChecklistView, 'forbidden' | 'not_found'>> {
  const { actor, auditId } = input;
  const { entityId } = actor;
  if (!deps.policy.can(actor, 'audits:audit:read')) return err('forbidden');
  const audit = await findVisibleAudit(deps, actor, auditId);
  if (!audit) return err('not_found');

  const approved = isPlanApproved(audit.completedSteps);
  const plan = approved ? await deps.audits.findPlan(entityId, auditId) : null;
  const criteria = [...(plan?.content.criteria ?? [])];
  const items = await deps.checklists.list(entityId, auditId);
  const names = new Map(
    items.length > 0
      ? (await deps.team.listActive(entityId)).map((m) => [m.userId, m.displayName])
      : [],
  );
  const status = checklistStatusOf(audit.completedSteps);
  return ok({
    status,
    canEdit: status === 'available' && mayEditChecklist(deps.policy, actor, audit),
    criteria,
    items: items.map(({ id, phase, question, criterion, revision, updatedBy, updatedAt }) => ({
      id,
      phase,
      question,
      criterion,
      revision,
      criterionInPlan: approved && criterion ? isInPlan(criterion, criteria) : null,
      lastChange: { displayName: names.get(updatedBy) ?? null, at: updatedAt },
    })),
  });
}
