import { err, ok, type Result } from '@app/kernel/result';
import type { AuditActor } from './actor.ts';
import type {
  AnnualAuditPlanFiles,
  AnnualAuditPlanRepository,
  AuditAccessPolicy,
} from './ports.ts';

// Also a replaced or an annulled one. It leaves no trace: only the heads of control reach it.
export async function downloadAnnualAuditPlan(
  deps: {
    annualPlans: AnnualAuditPlanRepository;
    annualPlanFiles: AnnualAuditPlanFiles;
    policy: AuditAccessPolicy;
  },
  { actor, versionId }: { actor: AuditActor; versionId: string },
): Promise<
  Result<{ bytes: Uint8Array; year: number; version: number }, 'forbidden' | 'not_found'>
> {
  if (!deps.policy.can(actor, 'audits:annual_plan:read')) return err('forbidden');
  const found = await deps.annualPlans.find(actor.entityId, versionId);
  if (!found) return err('not_found');
  const { year, version } = found;
  return ok({ bytes: await deps.annualPlanFiles.get(found), year, version });
}
