import { err, ok, type Result } from '@app/kernel/result';
import type { AuditActor } from './actor.ts';
import { listVisibleAudits, viewFor } from './audit-access.ts';
import type { AuditAccessPolicy, AuditRepository, AuditView } from './ports.ts';

// No pagination yet: a beta auditor has tens of audits.
export const auditListLimit = 200;

export async function listAudits(
  deps: { audits: AuditRepository; policy: AuditAccessPolicy },
  input: { actor: AuditActor },
): Promise<Result<AuditView[], 'forbidden'>> {
  const { actor } = input;
  if (!deps.policy.can(actor, 'audits:audit:read')) return err('forbidden');
  const audits = await listVisibleAudits(deps, actor, auditListLimit);
  return ok(audits.map((audit) => viewFor(deps.policy, actor, audit)));
}
