import { newId } from '@app/kernel/id';
import { ok, type Result } from '@app/kernel/result';
import {
  type AuditPlanContent,
  changeAuditPlan,
  type PlanChangeResult,
  type PlanRefusal,
} from '../domain/audit-plan.ts';
import { decideSuggestions } from '../domain/plan-suggestions.ts';
import type { AuditActor } from './actor.ts';
import { findAuditToPlan } from './audit-access.ts';
import { recordDecision } from './record-decision.ts';
import type { AuditAccessPolicy, AuditActivityLog, AuditRepository } from './ports.ts';

export interface SaveAuditPlanInput {
  actor: AuditActor;
  auditId: string;
  // The one that was read before writing.
  revision: number;
  content: AuditPlanContent;
  // The ones taken into the content; whether they were edited is told here, not by who sends them.
  acceptedSuggestionIds?: readonly string[];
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
  const { actor, auditId, revision, content, acceptedSuggestionIds = [], correlationId } = input;
  const { entityId, userId } = actor;
  const audit = await findAuditToPlan(deps, actor, auditId);
  if (!audit.ok) return audit;
  const saved = await deps.audits.updatePlan<Exclude<PlanChangeResult, { ok: true }>>(
    entityId,
    auditId,
    { planId: newId(), changeId: newId(), userId },
    ({ plan, proposal, ...state }) => {
      const change = changeAuditPlan(plan, { revision, content }, state);
      if (!change.ok) return change;
      const decisions = decideSuggestions(
        proposal?.suggestions ?? [],
        proposal?.decisions.map((d) => d.suggestionId) ?? [],
        change.value.content,
        acceptedSuggestionIds,
      ).map((used) => ({ ...used, entryId: newId() }));
      return ok({ ...change.value, decisions });
    },
  );
  if (!saved.ok) return saved;
  const { changed, plan, proposal } = saved.value;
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
  if (proposal) {
    const used = proposal.decisions.filter(
      (d) => d.decision !== 'rejected' && acceptedSuggestionIds.includes(d.suggestionId),
    );
    const where = { entityId, auditId, proposalId: proposal.id, correlationId };
    for (const decided of used) await recordDecision(deps, decided, where);
  }
  return ok({ changed });
}
