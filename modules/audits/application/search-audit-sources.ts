import { err, type Result } from '@app/kernel/result';
import type { AuditActor } from './actor.ts';
import { findVisibleAudit } from './audit-access.ts';
import type {
  AuditAccessPolicy,
  AuditRegulations,
  AuditRepository,
  RegulationSearchAnswer,
} from './ports.ts';

// The sources of an audit: its chosen norms and the documents of its entity, in force today.
export async function searchAuditSources(
  deps: {
    audits: AuditRepository;
    policy: AuditAccessPolicy;
    regulations: AuditRegulations;
    today: () => string;
  },
  input: { actor: AuditActor; auditId: string; query: string },
): Promise<Result<RegulationSearchAnswer, 'forbidden' | 'not_found' | 'unavailable'>> {
  const { actor, auditId, query } = input;
  if (!deps.policy.can(actor, 'audits:audit:read')) return err('forbidden');
  if (!(await findVisibleAudit(deps, actor, auditId))) {
    return err('not_found');
  }
  return deps.regulations.search({
    entityId: actor.entityId,
    query,
    asOf: deps.today(),
    codes: (await deps.audits.findSelection(actor.entityId, auditId)).map((r) => r.code),
  });
}
