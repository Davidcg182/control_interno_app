import { err, ok, type Result } from '@app/kernel/result';
import {
  canEditChecklist,
  canEditPlan,
  canManageParticipants,
} from '../domain/audit-participant.ts';
import { stepsOf } from '../domain/audit-steps.ts';
import type { AuditActor } from './actor.ts';
import type {
  AuditAccessPolicy,
  AuditRecord,
  AuditRepository,
  AuditTeamDirectory,
  AuditTeamMember,
  AuditView,
} from './ports.ts';

export const readsEveryAudit = (policy: AuditAccessPolicy, actor: AuditActor) =>
  policy.can(actor, 'audits:audit:read_all');

export const viewFor = (
  policy: AuditAccessPolicy,
  actor: AuditActor,
  { completedSteps, ...record }: AuditRecord,
): AuditView => ({
  ...record,
  steps: stepsOf(completedSteps),
  canManageParticipants: canManageParticipants(record.role, {
    assignOwn: policy.can(actor, 'audits:participant:assign'),
    assignAny: policy.can(actor, 'audits:participant:assign_all'),
  }),
  canAssignLead: policy.can(actor, 'audits:participant:assign_all'),
});

// Who can lead an audit: an active member of the entity who may edit audits.
export const findAssignableLead = async (
  team: AuditTeamDirectory,
  entityId: string,
  userId: string,
): Promise<AuditTeamMember | undefined> =>
  (await team.listActive(entityId)).find((m) => m.userId === userId && m.canEdit);

export const findVisibleAudit = (
  deps: { audits: AuditRepository; policy: AuditAccessPolicy },
  actor: AuditActor,
  auditId: string,
): Promise<AuditRecord | null> =>
  deps.audits.findVisible(
    actor.entityId,
    auditId,
    actor.userId,
    readsEveryAudit(deps.policy, actor),
  );

// The audit, for who may write its plan: its lead, or who edits every audit.
export async function findAuditToPlan(
  deps: { audits: AuditRepository; policy: AuditAccessPolicy },
  actor: AuditActor,
  auditId: string,
): Promise<Result<AuditRecord, 'forbidden' | 'not_found'>> {
  if (!deps.policy.can(actor, 'audits:audit:update')) return err('forbidden');
  const audit = await findVisibleAudit(deps, actor, auditId);
  if (!audit) return err('not_found');
  const editAny = deps.policy.can(actor, 'audits:audit:update_all');
  return canEditPlan(audit.role, { editAny }) ? ok(audit) : err('forbidden');
}

export const mayEditChecklist = (
  policy: AuditAccessPolicy,
  actor: AuditActor,
  audit: AuditRecord,
): boolean =>
  policy.can(actor, 'audits:checklist:update') &&
  canEditChecklist(audit.role, { editAny: policy.can(actor, 'audits:audit:update_all') });

// The audit, for who may write its checklist: everybody who takes part, or who edits every audit.
export async function findAuditToCheck(
  deps: { audits: AuditRepository; policy: AuditAccessPolicy },
  actor: AuditActor,
  auditId: string,
): Promise<Result<AuditRecord, 'forbidden' | 'not_found'>> {
  if (!deps.policy.can(actor, 'audits:checklist:update')) return err('forbidden');
  const audit = await findVisibleAudit(deps, actor, auditId);
  if (!audit) return err('not_found');
  return mayEditChecklist(deps.policy, actor, audit) ? ok(audit) : err('forbidden');
}

export const listVisibleAudits = (
  deps: { audits: AuditRepository; policy: AuditAccessPolicy },
  actor: AuditActor,
  limit: number,
): Promise<AuditRecord[]> =>
  deps.audits.listVisible(actor.entityId, actor.userId, readsEveryAudit(deps.policy, actor), limit);
