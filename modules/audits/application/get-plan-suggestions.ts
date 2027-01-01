import { err, ok, type Result } from '@app/kernel/result';
import { isPlanApproved } from '../domain/audit-plan.ts';
import type { PlanSuggestion } from '../domain/plan-suggestions.ts';
import type { AuditActor } from './actor.ts';
import { findAuditToPlan } from './audit-access.ts';
import type { AuditAccessPolicy, AuditPlanProposals, AuditRepository } from './ports.ts';

export interface PlanSuggestionsView {
  // The ones of the last proposal nobody has decided.
  suggestions: PlanSuggestion[];
  // The norms of the audit it found no applicable article for.
  uncoveredCodes: string[];
  discarded: number;
}

export async function pendingSuggestions(
  deps: { audits: AuditRepository; proposals: AuditPlanProposals },
  entityId: string,
  auditId: string,
): Promise<PlanSuggestionsView> {
  const proposal = await deps.proposals.latest(entityId, auditId);
  if (!proposal) return { suggestions: [], uncoveredCodes: [], discarded: 0 };
  const chosen = new Set((await deps.audits.findSelection(entityId, auditId)).map((r) => r.code));
  const decided = new Set(proposal.decisions.map((d) => d.suggestionId));
  return {
    suggestions: proposal.suggestions.filter(
      (s) => !decided.has(s.id) && (s.field !== 'criteria' || chosen.has(s.regulationCode)),
    ),
    uncoveredCodes: proposal.uncoveredCodes.filter((code) => chosen.has(code)),
    discarded: proposal.discarded,
  };
}

export async function getPlanSuggestions(
  deps: { audits: AuditRepository; proposals: AuditPlanProposals; policy: AuditAccessPolicy },
  { actor, auditId }: { actor: AuditActor; auditId: string },
): Promise<Result<PlanSuggestionsView, 'forbidden' | 'not_found' | 'plan_approved'>> {
  const audit = await findAuditToPlan(deps, actor, auditId);
  if (!audit.ok) return audit;
  if (isPlanApproved(audit.value.completedSteps)) return err('plan_approved');
  return ok(await pendingSuggestions(deps, actor.entityId, auditId));
}
