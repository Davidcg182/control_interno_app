import { err, ok, type Result } from '@app/kernel/result';
import { canEditContent } from '../domain/audit-participant.ts';
import { criteriaUsing, emptyAuditPlan, isPlanApproved } from '../domain/audit-plan.ts';
import { canRemoveRegulation } from '../domain/audit-regulations.ts';
import type { AuditActor } from './actor.ts';
import { findVisibleAudit } from './audit-access.ts';
import type {
  AuditAccessPolicy,
  AuditRegulations,
  AuditRepository,
  AvailableRegulation,
} from './ports.ts';

export interface AuditRegulationsView {
  // A null title is a norm no longer in force: it stays chosen, but cannot be added again.
  // canRemove says who may; one used in a criterion of the plan stays, whoever asks.
  selected: { code: string; title: string | null; canRemove: boolean; usedInCriteria: number[] }[];
  available: Pick<AvailableRegulation, 'code' | 'title'>[];
  canEdit: boolean;
  // Why nobody can change them: they are part of what was signed.
  planApproved: boolean;
}

export async function getAuditRegulations(
  deps: {
    audits: AuditRepository;
    policy: AuditAccessPolicy;
    regulations: AuditRegulations;
    today: () => string;
  },
  input: { actor: AuditActor; auditId: string },
): Promise<Result<AuditRegulationsView, 'forbidden' | 'not_found'>> {
  const { actor, auditId } = input;
  if (!deps.policy.can(actor, 'audits:audit:read')) return err('forbidden');
  const audit = await findVisibleAudit(deps, actor, auditId);
  if (!audit) return err('not_found');
  const editAny = deps.policy.can(actor, 'audits:audit:update_all');
  const planApproved = isPlanApproved(audit.completedSteps);
  const canEdit =
    deps.policy.can(actor, 'audits:audit:update') &&
    canEditContent(audit.role, { editAny }) &&
    !planApproved;
  const chosen = await deps.audits.findSelection(actor.entityId, auditId);
  const plan = await deps.audits.findPlan(actor.entityId, auditId);
  const available = await deps.regulations.listAvailable({ asOf: deps.today() });
  const titles = new Map(available.map((r) => [r.code, r.title]));
  return ok({
    selected: chosen.map((regulation) => ({
      code: regulation.code,
      title: titles.get(regulation.code) ?? null,
      canRemove: canEdit && canRemoveRegulation(regulation, { userId: actor.userId, editAny }),
      usedInCriteria: criteriaUsing(plan?.content ?? emptyAuditPlan, regulation.code),
    })),
    available: available.map(({ code, title }) => ({ code, title })),
    canEdit,
    planApproved,
  });
}
