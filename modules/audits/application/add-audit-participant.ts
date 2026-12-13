import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import type { AuditActor } from './actor.ts';
import { findVisibleAudit, viewFor } from './audit-access.ts';
import type {
  AuditAccessPolicy,
  AuditActivityLog,
  AuditRepository,
  AuditTeamDirectory,
} from './ports.ts';

// The part in the audit comes from what the person may do when they are added.
export async function addAuditParticipant(
  deps: {
    audits: AuditRepository;
    activityLog: AuditActivityLog;
    policy: AuditAccessPolicy;
    team: AuditTeamDirectory;
  },
  input: { actor: AuditActor; auditId: string; userId: string; correlationId?: string },
): Promise<Result<void, 'forbidden' | 'not_found'>> {
  const { actor, auditId, userId, correlationId } = input;
  const { entityId } = actor;
  if (!deps.policy.can(actor, 'audits:audit:read')) return err('forbidden');
  const audit = await findVisibleAudit(deps, actor, auditId);
  if (!audit) return err('not_found');
  if (!viewFor(deps.policy, actor, audit).canManageParticipants) return err('forbidden');
  const member = (await deps.team.listActive(entityId)).find((m) => m.userId === userId);
  if (!member) return err('not_found');
  const role = member.canEdit ? 'auditor' : 'assistant';
  const added = await deps.audits.addParticipant({ auditId, entityId, userId, role });
  if (!added) return ok(undefined);
  await deps.activityLog.record({
    id: newId(),
    entityId,
    recordedBy: actor.userId,
    origin: 'user',
    action: 'audits:participant:added',
    subject: { type: 'audit', id: auditId },
    ...(correlationId === undefined ? {} : { correlationId }),
  });
  return ok(undefined);
}
