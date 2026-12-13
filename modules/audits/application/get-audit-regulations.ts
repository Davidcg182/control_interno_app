import { err, ok, type Result } from '@app/kernel/result';
import type { AuditActor } from './actor.ts';
import { findVisibleAudit } from './audit-access.ts';
import type {
  AuditAccessPolicy,
  AuditRegulations,
  AuditRepository,
  AvailableRegulation,
} from './ports.ts';

export async function getAuditRegulations(
  deps: {
    audits: AuditRepository;
    policy: AuditAccessPolicy;
    regulations: AuditRegulations;
    today: () => string;
  },
  input: { actor: AuditActor; auditId: string },
): Promise<
  Result<{ selected: string[]; available: AvailableRegulation[] }, 'forbidden' | 'not_found'>
> {
  const { actor, auditId } = input;
  if (!deps.policy.can(actor, 'audits:audit:read')) return err('forbidden');
  if (!(await findVisibleAudit(deps, actor, auditId))) {
    return err('not_found');
  }
  return ok({
    selected: await deps.audits.findSelection(actor.entityId, auditId),
    available: await deps.regulations.listAvailable({ asOf: deps.today() }),
  });
}
