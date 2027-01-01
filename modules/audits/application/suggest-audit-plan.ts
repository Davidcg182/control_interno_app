import { err, ok, type Result } from '@app/kernel/result';
import type { AuditParticipantRole } from '../domain/audit-participant.ts';
import { emptyAuditPlan, isPlanApproved } from '../domain/audit-plan.ts';
import {
  type ConsultedPassage,
  type MissingPlanData,
  missingForSuggestions,
  reviewDraft,
} from '../domain/plan-suggestions.ts';
import type { AuditActor } from './actor.ts';
import { findAuditToPlan } from './audit-access.ts';
import { pendingSuggestions, type PlanSuggestionsView } from './get-plan-suggestions.ts';
import type {
  AuditAccessPolicy,
  AuditActivityLog,
  AuditPlanProposals,
  AuditRegulations,
  AuditRepository,
  PlanAdviceFailure,
  PlanAdviceRequest,
  PlanAdvisor,
} from './ports.ts';

export interface SuggestAuditPlanInput {
  actor: AuditActor;
  auditId: string;
  // The same one in a retry: a proposal already kept is given back without asking again.
  proposalId: string;
  // Asked for after backup_available: another model answers, slower.
  useBackup?: boolean;
  correlationId?: string;
}

export type SuggestAuditPlanResult =
  | Result<
      PlanSuggestionsView,
      | 'forbidden'
      | 'not_found'
      | 'plan_approved'
      | 'daily_limit'
      | 'backup_available'
      | PlanAdviceFailure
    >
  | { ok: false; error: 'missing_plan_data'; missing: MissingPlanData[] };

// So one audit does not spend the quota every entity shares.
const proposalsPerDay = 5;

// Enough for every norm to take part and for the model to read them all.
const passagesPerNorm = (norms: number) => Math.max(1, Math.min(8, Math.floor(40 / norms)));

const countRoles = (participants: readonly { role: AuditParticipantRole }[]) => {
  const count = (wanted: AuditParticipantRole) =>
    participants.filter(({ role }) => role === wanted).length;
  return {
    leadAuditors: count('lead_auditor'),
    auditors: count('auditor'),
    assistants: count('assistant'),
  };
};

/** Everything a figure of the resources and the risks may come from. */
export const planTextsOf = (request: Omit<PlanAdviceRequest, 'passages'>): string[] => [
  request.title,
  request.objective,
  request.scope,
  request.auditedArea,
  request.auditedProcess,
  ...Object.values(request.team).map(String),
];

/** What the model reads of each passage: neither its ids nor its citation. */
export const readablePassages = (passages: readonly ConsultedPassage[]) =>
  passages.map(({ ref, heading, leadIn, text }) => ({
    ref,
    heading,
    ...(leadIn ? { leadIn } : {}),
    text,
  }));

// No transaction stays open while the model answers, which may take more than a minute.
export async function suggestAuditPlan(
  deps: {
    audits: AuditRepository;
    proposals: AuditPlanProposals;
    regulations: AuditRegulations;
    advisor: PlanAdvisor;
    backupAdvisor?: PlanAdvisor | undefined;
    activityLog: AuditActivityLog;
    policy: AuditAccessPolicy;
    today: () => string;
    dayStart: () => Date;
  },
  input: SuggestAuditPlanInput,
): Promise<SuggestAuditPlanResult> {
  const { actor, auditId, proposalId, useBackup, correlationId } = input;
  const backup = deps.backupAdvisor;
  const { entityId, userId } = actor;
  const found = await findAuditToPlan(deps, actor, auditId);
  if (!found.ok) return found;
  const audit = found.value;

  const answer = async (requestedBy: string) => {
    await deps.activityLog.record({
      id: proposalId,
      entityId,
      recordedBy: requestedBy,
      origin: 'ai',
      action: 'audits:plan_proposal:created',
      subject: { type: 'audit', id: auditId },
      details: { proposalId },
      ...(correlationId === undefined ? {} : { correlationId }),
    });
    return ok(await pendingSuggestions(deps, entityId, auditId));
  };
  const kept = await deps.proposals.find(entityId, auditId, proposalId);
  if (kept) return answer(kept.requestedBy);

  if (isPlanApproved(audit.completedSteps)) return err('plan_approved');
  const plan = await deps.audits.findPlan(entityId, auditId);
  const codes = (await deps.audits.findSelection(entityId, auditId)).map((r) => r.code);
  const missing = missingForSuggestions(plan?.content ?? emptyAuditPlan, codes);
  if (!plan || missing.length > 0) return { ok: false, error: 'missing_plan_data', missing };
  const today = await deps.proposals.countSince(entityId, auditId, deps.dayStart());
  if (today >= proposalsPerDay) return err('daily_limit');

  const { objective, scope, auditedArea, auditedProcess } = plan.content;
  const searched = await deps.regulations.findPassages({
    query: `${objective}\n${scope}`,
    asOf: deps.today(),
    codes,
    perNorm: passagesPerNorm(codes.length),
  });
  if (!searched.ok) return searched;
  const passages: ConsultedPassage[] = searched.value.map((passage, index) => ({
    ...passage,
    ref: `F-${String(index + 1).padStart(2, '0')}`,
  }));
  const about = {
    title: audit.title,
    objective,
    scope,
    auditedArea,
    auditedProcess,
    team: countRoles(await deps.audits.listParticipants(entityId, auditId)),
  };
  const advisor = (useBackup ? backup : undefined) ?? deps.advisor;
  const advised = await advisor.suggest({
    ...about,
    passages: readablePassages(passages),
  });
  // Not chained here: whoever waits is told first, and each model gets its whole time.
  if (!advised.ok && advised.error === 'quota_exhausted' && backup && advisor !== backup) {
    return err('backup_available');
  }
  if (!advised.ok) return advised;
  const { draft, model, promptVersion } = advised.value;
  const reviewed = reviewDraft(draft, {
    passages,
    chosenCodes: codes,
    planTexts: planTextsOf(about),
  });
  if (reviewed.suggestions.length === 0) return err('invalid_output');

  await deps.proposals.save({
    ...reviewed,
    id: proposalId,
    entityId,
    auditId,
    planId: plan.id,
    planRevision: plan.revision,
    requestedBy: userId,
    model,
    promptVersion,
  });
  return answer(userId);
}
