import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { canEditContent } from '../domain/audit-participant.ts';
import { isPlanApproved } from '../domain/audit-plan.ts';
import { changeSelection, type SelectionRefusal } from '../domain/audit-regulations.ts';
import type { AuditActor } from './actor.ts';
import { findVisibleAudit } from './audit-access.ts';
import type {
  AuditAccessPolicy,
  AuditActivityLog,
  AuditRegulations,
  AuditRepository,
} from './ports.ts';

export interface ChangeAuditRegulationsInput {
  actor: AuditActor;
  auditId: string;
  add: readonly string[];
  remove: readonly string[];
  correlationId?: string;
}

export type ChangeAuditRegulationsResult =
  | Result<{ changed: boolean }, 'forbidden' | 'not_found' | SelectionRefusal>
  | { ok: false; error: 'unknown_codes'; codes: string[] };

// Only national norms in force today can be added. Sending the same change again changes nothing
// and records nothing, so a retry is harmless.
export async function changeAuditRegulations(
  deps: {
    audits: AuditRepository;
    activityLog: AuditActivityLog;
    policy: AuditAccessPolicy;
    regulations: AuditRegulations;
    today: () => string;
  },
  input: ChangeAuditRegulationsInput,
): Promise<ChangeAuditRegulationsResult> {
  const { actor, auditId, add, remove, correlationId } = input;
  if (!deps.policy.can(actor, 'audits:audit:update')) return err('forbidden');
  const audit = await findVisibleAudit(deps, actor, auditId);
  if (!audit) return err('not_found');
  // Reading an audit is not taking part in it; only update_all edits without a part.
  const editAny = deps.policy.can(actor, 'audits:audit:update_all');
  if (!canEditContent(audit.role, { editAny })) return err('forbidden');
  const unknown = await notInForce(deps, actor.entityId, auditId, add);
  if (unknown.length > 0) return { ok: false, error: 'unknown_codes', codes: unknown };
  const updated = await deps.audits.updateSelection(
    actor.entityId,
    auditId,
    (current, inUse, steps) =>
      changeSelection(
        current,
        { add, remove },
        { userId: actor.userId, editAny },
        { approved: isPlanApproved(steps), inUse },
      ),
  );
  if (!updated.ok) return updated;
  const { added, removed } = updated.value;
  if (added.length + removed.length === 0) return ok({ changed: false });
  await deps.activityLog.record({
    id: newId(),
    entityId: actor.entityId,
    recordedBy: actor.userId,
    origin: 'user',
    action: 'audits:audit:regulations_updated',
    subject: { type: 'audit', id: auditId },
    ...(correlationId === undefined ? {} : { correlationId }),
  });
  return ok({ changed: true });
}

// A norm already chosen may have been retired since: naming it again is not adding it.
async function notInForce(
  deps: { audits: AuditRepository; regulations: AuditRegulations; today: () => string },
  entityId: string,
  auditId: string,
  codes: readonly string[],
): Promise<string[]> {
  if (codes.length === 0) return [];
  const known = new Set(
    [
      ...(await deps.audits.findSelection(entityId, auditId)),
      ...(await deps.regulations.listAvailable({ asOf: deps.today() })),
    ].map((r) => r.code),
  );
  return codes.filter((code) => !known.has(code)).sort();
}
