import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import type { AuditActor } from './actor.ts';
import { findAssignableLead, findVisibleAudit } from './audit-access.ts';
import type {
  AuditAccessPolicy,
  AuditActivityLog,
  AuditRepository,
  AuditTeamDirectory,
} from './ports.ts';

export async function assignAuditLead(
  deps: {
    audits: AuditRepository;
    activityLog: AuditActivityLog;
    policy: AuditAccessPolicy;
    team: AuditTeamDirectory;
  },
  input: { actor: AuditActor; auditId: string; userId: string; correlationId?: string },
): Promise<Result<void, 'forbidden' | 'not_found' | 'lead_not_assignable'>> {
  const { actor, auditId, userId, correlationId } = input;
  const { entityId } = actor;
  if (!deps.policy.can(actor, 'audits:participant:assign_all')) return err('forbidden');
  if (!(await findVisibleAudit(deps, actor, auditId))) return err('not_found');
  if (!(await findAssignableLead(deps.team, entityId, userId))) return err('lead_not_assignable');
  const lead = { auditId, entityId, role: 'lead_auditor' as const };
  const changed = await deps.audits.assignLead({ ...lead, userId });
  if (!changed) return ok(undefined);
  const { previousLeadUserId } = changed;
  try {
    await deps.activityLog.record({
      id: newId(),
      entityId,
      recordedBy: actor.userId,
      origin: 'user',
      action: 'audits:audit:lead_changed',
      subject: { type: 'audit', id: auditId },
      details: { previousLeadUserId, leadUserId: userId },
      ...(correlationId === undefined ? {} : { correlationId }),
    });
  } catch (error) {
    // A retry would find nothing to change and the change would never be logged: undo it.
    await deps.audits.assignLead({ ...lead, userId: previousLeadUserId });
    throw error;
  }
  return ok(undefined);
}
