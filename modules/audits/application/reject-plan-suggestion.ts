import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { isPlanApproved } from '../domain/audit-plan.ts';
import type { AuditActor } from './actor.ts';
import { findAuditToPlan } from './audit-access.ts';
import type {
  AuditAccessPolicy,
  AuditActivityLog,
  AuditPlanProposals,
  AuditRepository,
} from './ports.ts';
import { recordDecision } from './record-decision.ts';

export async function rejectPlanSuggestion(
  deps: {
    audits: AuditRepository;
    proposals: AuditPlanProposals;
    activityLog: AuditActivityLog;
    policy: AuditAccessPolicy;
  },
  input: { actor: AuditActor; auditId: string; suggestionId: string; correlationId?: string },
): Promise<Result<undefined, 'forbidden' | 'not_found' | 'plan_approved' | 'suggestion_decided'>> {
  const { actor, auditId, suggestionId, correlationId } = input;
  const { entityId, userId } = actor;
  const audit = await findAuditToPlan(deps, actor, auditId);
  if (!audit.ok) return audit;
  if (isPlanApproved(audit.value.completedSteps)) return err('plan_approved');
  const rejected = await deps.proposals.reject(entityId, auditId, {
    suggestionId,
    entryId: newId(),
    userId,
  });
  if (!rejected.ok) return rejected;
  const { proposalId, rejection } = rejected.value;
  await recordDecision(deps, rejection, { entityId, auditId, proposalId, correlationId });
  return ok(undefined);
}
