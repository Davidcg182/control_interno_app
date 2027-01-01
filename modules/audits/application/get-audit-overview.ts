import { err, ok, type Result } from '@app/kernel/result';
import { canEditPlan } from '../domain/audit-participant.ts';
import { type AuditStep, stepsOf } from '../domain/audit-steps.ts';
import { byUrgency, type PlanAttention, planAttentionOf } from '../domain/plan-attention.ts';
import type { AuditActor } from './actor.ts';
import { readsEveryAudit } from './audit-access.ts';
import { auditListLimit } from './list-audits.ts';
import type {
  AuditAccessPolicy,
  AuditRecord,
  AuditRepository,
  AuditTeamDirectory,
} from './ports.ts';

export interface AuditOverview {
  // The most urgent first, and then the most recent.
  audits: (Pick<AuditRecord, 'id' | 'title' | 'role'> & {
    // null: the lead is disabled.
    leadName: string | null;
    // null: every step is completed.
    currentStep: AuditStep | null;
    // The actor is who approves the plan and gets it signed.
    canAct: boolean;
    plan: PlanAttention;
  })[];
  // There are older ones, left out.
  truncated: boolean;
}

export async function getAuditOverview(
  deps: {
    audits: AuditRepository;
    policy: AuditAccessPolicy;
    team: AuditTeamDirectory;
    today: () => string;
  },
  { actor }: { actor: AuditActor },
): Promise<Result<AuditOverview, 'forbidden'>> {
  const { audits, policy, team } = deps;
  const { entityId, userId } = actor;
  if (!policy.can(actor, 'audits:audit:read')) return err('forbidden');
  const includeAll = readsEveryAudit(policy, actor);
  const found = await audits.listOverview(entityId, userId, includeAll, auditListLimit + 1);
  const members = found.length > 0 ? await team.listActive(entityId) : [];
  const names = new Map(members.map((m) => [m.userId, m.displayName]));
  const updates = policy.can(actor, 'audits:audit:update');
  const editAny = policy.can(actor, 'audits:audit:update_all');
  const today = deps.today();
  return ok({
    audits: found
      .slice(0, auditListLimit)
      .map((audit) => ({
        id: audit.id,
        title: audit.title,
        role: audit.role,
        leadName: names.get(audit.leadUserId) ?? null,
        currentStep:
          stepsOf(audit.completedSteps).find((s) => s.status === 'available')?.step ?? null,
        canAct: updates && canEditPlan(audit.role, { editAny }),
        plan: planAttentionOf(audit, today),
      }))
      .sort((a, b) => byUrgency(a.plan, b.plan)),
    truncated: found.length > auditListLimit,
  });
}
