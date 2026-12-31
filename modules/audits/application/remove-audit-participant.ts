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

export async function removeAuditParticipant(
  deps: {
    audits: AuditRepository;
    activityLog: AuditActivityLog;
    policy: AuditAccessPolicy;
    team: AuditTeamDirectory;
  },
  input: { actor: AuditActor; auditId: string; userId: string; correlationId?: string },
): Promise<Result<void, 'forbidden' | 'not_found' | 'lead_cannot_be_removed'>> {
  const { actor, auditId, userId, correlationId } = input;
  const { entityId } = actor;
  if (!deps.policy.can(actor, 'audits:audit:read')) return err('forbidden');
  const audit = await findVisibleAudit(deps, actor, auditId);
  if (!audit) return err('not_found');
  if (!viewFor(deps.policy, actor, audit).canManageParticipants) return err('forbidden');
  const taking = await deps.audits.listParticipants(entityId, auditId);
  const participant = taking.find((p) => p.userId === userId);
  if (!participant) {
    // Removing a colleague who is not there is a no-op; anyone else does not exist here.
    const members = await deps.team.listActive(entityId);
    return members.some((m) => m.userId === userId) ? ok(undefined) : err('not_found');
  }
  if (participant.role === 'lead_auditor') return err('lead_cannot_be_removed');
  // Nothing removed: they left or became the lead meanwhile, so there is nothing to record.
  if (!(await deps.audits.removeParticipant(entityId, auditId, userId))) return ok(undefined);
  await deps.activityLog.record({
    id: newId(),
    entityId,
    recordedBy: actor.userId,
    origin: 'user',
    action: 'audits:participant:removed',
    subject: { type: 'audit', id: auditId },
    ...(correlationId === undefined ? {} : { correlationId }),
  });
  return ok(undefined);
}
