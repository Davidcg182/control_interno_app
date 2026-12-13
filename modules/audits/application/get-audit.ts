import { err, ok, type Result } from '@app/kernel/result';
import type { AuditActor } from './actor.ts';
import { findVisibleAudit, viewFor } from './audit-access.ts';
import type { AuditAccessPolicy, AuditRepository, AuditView } from './ports.ts';

export async function getAudit(
  deps: { audits: AuditRepository; policy: AuditAccessPolicy },
  input: { actor: AuditActor; auditId: string },
): Promise<Result<AuditView, 'forbidden' | 'not_found'>> {
  const { actor, auditId } = input;
  if (!deps.policy.can(actor, 'audits:audit:read')) return err('forbidden');
  const audit = await findVisibleAudit(deps, actor, auditId);
  return audit ? ok(viewFor(deps.policy, actor, audit)) : err('not_found');
}
