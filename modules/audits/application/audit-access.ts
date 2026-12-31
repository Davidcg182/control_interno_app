import { canManageParticipants } from '../domain/audit-participant.ts';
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

const readsEveryAudit = (policy: AuditAccessPolicy, actor: AuditActor) =>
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

export const listVisibleAudits = (
  deps: { audits: AuditRepository; policy: AuditAccessPolicy },
  actor: AuditActor,
  limit: number,
): Promise<AuditRecord[]> =>
  deps.audits.listVisible(actor.entityId, actor.userId, readsEveryAudit(deps.policy, actor), limit);
