import { err, ok, type Result } from '@app/kernel/result';
import { checkAnnualPlanYear } from '../domain/annual-audit-plan.ts';
import type { AuditActor } from './actor.ts';
import { checkPdf } from './pdf-file.ts';
import type {
  AnnualAuditPlanFiles,
  AnnualAuditPlanRepository,
  AuditAccessPolicy,
  AuditActivityLog,
} from './ports.ts';
import { recordAnnualPlanEvent } from './record-annual-plan-event.ts';

// The file goes first: if the row fails after it, what is left is a file nobody reaches, and never
// a plan without its file.
export async function registerAnnualAuditPlan(
  deps: {
    annualPlans: AnnualAuditPlanRepository;
    annualPlanFiles: AnnualAuditPlanFiles;
    activityLog: AuditActivityLog;
    policy: AuditAccessPolicy;
    today: () => string;
  },
  input: {
    actor: AuditActor;
    year: number;
    // The same one in every attempt of a request.
    versionId: string;
    bytes: Uint8Array;
    correlationId?: string;
  },
): Promise<Result<undefined, 'forbidden' | 'invalid_year' | 'not_a_pdf' | 'too_large'>> {
  const { actor, year, versionId, bytes, correlationId } = input;
  const { entityId, userId } = actor;
  if (!deps.policy.can(actor, 'audits:annual_plan:register')) return err('forbidden');
  const kept = await deps.annualPlans.find(entityId, versionId);
  if (!kept) {
    const allowed = checkAnnualPlanYear(year, deps.today());
    if (!allowed.ok) return allowed;
    const pdf = checkPdf(bytes);
    if (!pdf.ok) return pdf;
    const file = await deps.annualPlanFiles.put({ entityId, versionId }, bytes);
    await deps.annualPlans.save(entityId, { ...file, id: versionId, year, uploadedBy: userId });
  }
  await recordAnnualPlanEvent(deps, {
    id: versionId,
    entityId,
    recordedBy: kept?.uploadedBy ?? userId,
    action: 'audits:annual_plan:registered',
    versionId,
    correlationId,
  });
  return ok(undefined);
}
