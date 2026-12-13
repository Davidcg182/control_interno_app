import { err, ok, type Result } from '@app/kernel/result';
import { Audit } from '../domain/audit.ts';
import { leadOf } from '../domain/audit-participant.ts';
import type { AuditActor } from './actor.ts';
import { findVisibleAudit, viewFor } from './audit-access.ts';
import type { AuditAccessPolicy, AuditActivityLog, AuditRepository, AuditView } from './ports.ts';

export interface CreateAuditInput {
  actor: AuditActor;
  auditId: string;
  title: string;
  correlationId?: string;
}

// Every step is idempotent by auditId: a retry with the same id (same idempotency key) completes
// whatever a failed attempt left out. The entry reuses the audit id: one creation per audit.
export async function createAudit(
  deps: { audits: AuditRepository; activityLog: AuditActivityLog; policy: AuditAccessPolicy },
  input: CreateAuditInput,
): Promise<Result<AuditView, 'forbidden' | 'invalid_title'>> {
  const { actor, auditId, correlationId } = input;
  if (!deps.policy.can(actor, 'audits:audit:create')) return err('forbidden');
  const audit = Audit.create({ id: auditId, entityId: actor.entityId, title: input.title });
  if (!audit.ok) return audit;
  await deps.audits.create(audit.value, leadOf(audit.value, actor.userId));
  await deps.activityLog.record({
    id: auditId,
    entityId: actor.entityId,
    recordedBy: actor.userId,
    origin: 'user',
    action: 'audits:audit:created',
    subject: { type: 'audit', id: auditId },
    ...(correlationId === undefined ? {} : { correlationId }),
  });
  const created = await findVisibleAudit(deps, actor, auditId);
  if (!created) throw new Error('Audit vanished right after its creation');
  return ok(viewFor(deps.policy, actor, created));
}
