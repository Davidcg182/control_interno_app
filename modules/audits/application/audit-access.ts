import { canManageParticipants } from '../domain/audit-participant.ts';
import type { AuditActor } from './actor.ts';
import type { AuditAccessPolicy, AuditRecord, AuditRepository, AuditView } from './ports.ts';

const readsEveryAudit = (policy: AuditAccessPolicy, actor: AuditActor) =>
  policy.can(actor, 'audits:audit:read_all');

export const viewFor = (
  policy: AuditAccessPolicy,
  actor: AuditActor,
  record: AuditRecord,
): AuditView => ({
  ...record,
  canManageParticipants: canManageParticipants(record.role, {
    assignOwn: policy.can(actor, 'audits:participant:assign'),
    assignAny: policy.can(actor, 'audits:participant:assign_all'),
  }),
});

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
