import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { canEditContent } from '../domain/audit-participant.ts';
import { sameSelection, selectRegulations } from '../domain/audit-regulations.ts';
import type { AuditActor } from './actor.ts';
import { findVisibleAudit } from './audit-access.ts';
import type {
  AuditAccessPolicy,
  AuditActivityLog,
  AuditRegulations,
  AuditRepository,
} from './ports.ts';

export interface SetAuditRegulationsInput {
  actor: AuditActor;
  auditId: string;
  codes: readonly string[];
  correlationId?: string;
}

export type SetAuditRegulationsResult =
  | Result<{ selected: string[]; changed: boolean }, 'forbidden' | 'not_found' | 'too_many_codes'>
  | { ok: false; error: 'unknown_codes'; codes: string[] };

// Only national norms in force today can be chosen. Saving the same choice again changes nothing
// and records nothing, so a retried PUT is harmless.
export async function setAuditRegulations(
  deps: {
    audits: AuditRepository;
    activityLog: AuditActivityLog;
    policy: AuditAccessPolicy;
    regulations: AuditRegulations;
    today: () => string;
  },
  input: SetAuditRegulationsInput,
): Promise<SetAuditRegulationsResult> {
  const { actor, auditId, correlationId } = input;
  if (!deps.policy.can(actor, 'audits:audit:update')) return err('forbidden');
  const audit = await findVisibleAudit(deps, actor, auditId);
  if (!audit) return err('not_found');
  // Reading an audit is not taking part in it; only update_all edits without a part.
  const editAny = deps.policy.can(actor, 'audits:audit:update_all');
  if (!canEditContent(audit.role, { editAny })) return err('forbidden');
  const selection = selectRegulations(auditId, input.codes);
  if (!selection.ok) return selection;
  const available = new Set(
    (await deps.regulations.listAvailable({ asOf: deps.today() })).map((r) => r.code),
  );
  const unknown = selection.value.codes.filter((code) => !available.has(code));
  if (unknown.length > 0) return { ok: false, error: 'unknown_codes', codes: unknown };
  const selected = [...selection.value.codes];
  const current = await deps.audits.findSelection(actor.entityId, auditId);
  if (sameSelection(current, selected)) return ok({ selected, changed: false });
  await deps.audits.saveSelection(actor.entityId, selection.value);
  await deps.activityLog.record({
    id: newId(),
    entityId: actor.entityId,
    recordedBy: actor.userId,
    origin: 'user',
    action: 'audits:audit:regulations_updated',
    subject: { type: 'audit', id: auditId },
    ...(correlationId === undefined ? {} : { correlationId }),
  });
  return ok({ selected, changed: true });
}
