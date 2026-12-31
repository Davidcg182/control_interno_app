import { err, ok, type Result } from '@app/kernel/result';
import { Audit } from '../domain/audit.ts';
import { leadOf } from '../domain/audit-participant.ts';
import type { AuditActor } from './actor.ts';
import { findAssignableLead, viewFor } from './audit-access.ts';
import type {
  AuditAccessPolicy,
  AuditActivityLog,
  AuditRepository,
  AuditTeamDirectory,
  AuditView,
} from './ports.ts';

export interface CreateAuditInput {
  actor: AuditActor;
  auditId: string;
  title: string;
  leadUserId: string;
  correlationId?: string;
}

// Every step is idempotent by auditId: a retry with the same id (same idempotency key) completes
// whatever a failed attempt left out. The entry reuses the audit id: one creation per audit.
export async function createAudit(
  deps: {
    audits: AuditRepository;
    activityLog: AuditActivityLog;
    policy: AuditAccessPolicy;
    team: AuditTeamDirectory;
  },
  input: CreateAuditInput,
): Promise<Result<AuditView, 'forbidden' | 'invalid_title' | 'lead_not_assignable'>> {
  const { actor, auditId, leadUserId, correlationId } = input;
  const { entityId } = actor;
  if (!deps.policy.can(actor, 'audits:audit:create')) return err('forbidden');
  // Read with includeAll: the creator gets their audit back even when someone else leads it.
  const find = () => deps.audits.findVisible(entityId, auditId, actor.userId, true);
  // A retry skips the checks: the lead may have changed or stopped being assignable since.
  if (!(await find())) {
    const audit = Audit.create({ id: auditId, entityId, title: input.title });
    if (!audit.ok) return audit;
    if (!(await findAssignableLead(deps.team, entityId, leadUserId))) {
      return err('lead_not_assignable');
    }
    await deps.audits.create(audit.value, leadOf(audit.value, leadUserId));
  }
  await deps.activityLog.record({
    id: auditId,
    entityId,
    recordedBy: actor.userId,
    origin: 'user',
    action: 'audits:audit:created',
    subject: { type: 'audit', id: auditId },
    details: { leadUserId },
    ...(correlationId === undefined ? {} : { correlationId }),
  });
  const created = await find();
  if (!created) throw new Error('Audit vanished right after its creation');
  return ok(viewFor(deps.policy, actor, created));
}
