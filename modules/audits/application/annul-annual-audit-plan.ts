import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { checkAnnualPlanAnnulment } from '../domain/annual-audit-plan.ts';
import type { AuditActor } from './actor.ts';
import type { AnnualAuditPlanRepository, AuditAccessPolicy, AuditActivityLog } from './ports.ts';
import { recordAnnualPlanEvent } from './record-annual-plan-event.ts';

// Any head of control annuls what another one uploaded: the plan belongs to the entity.
export async function annulAnnualAuditPlan(
  deps: {
    annualPlans: AnnualAuditPlanRepository;
    activityLog: AuditActivityLog;
    policy: AuditAccessPolicy;
  },
  input: { actor: AuditActor; versionId: string; reason: string; correlationId?: string },
): Promise<Result<undefined, 'forbidden' | 'not_found' | 'invalid_reason' | 'not_latest'>> {
  const { actor, versionId, reason, correlationId } = input;
  const { entityId, userId } = actor;
  if (!deps.policy.can(actor, 'audits:annual_plan:annul')) return err('forbidden');
  const version = await deps.annualPlans.find(entityId, versionId);
  if (!version) return err('not_found');
  const requested = { id: newId(), versionId, reason, annulledBy: userId };
  const check = async () => {
    const versions = await deps.annualPlans.list(entityId);
    return checkAnnualPlanAnnulment(
      versions.filter((v) => v.year === version.year),
      requested,
    );
  };

  let checked = await check();
  // Refused by the store: another head of control decided first, and checking again says what.
  if (checked.ok && checked.value.status === 'new') {
    if (!(await deps.annualPlans.saveAnnulment(entityId, checked.value.annulment))) {
      checked = await check();
      // Another version came and was annulled in between: nothing was kept, so nothing is recorded.
      if (checked.ok && checked.value.status === 'new') return err('not_latest');
    }
  }
  if (!checked.ok) return checked;
  const { annulment } = checked.value;
  if (annulment.annulledBy === userId) {
    await recordAnnualPlanEvent(deps, {
      id: annulment.id,
      entityId,
      recordedBy: userId,
      action: 'audits:annual_plan:annulled',
      versionId,
      correlationId,
    });
  }
  return ok(undefined);
}
