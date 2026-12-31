import { err, ok, type Result } from '@app/kernel/result';
import { auditPlanForm } from '../domain/audit-plan-form.ts';
import type { AuditActor } from './actor.ts';
import { findVisibleAudit } from './audit-access.ts';
import { type AuditFormRequestDeps, formRequestOf } from './audit-form-request.ts';
import type { AuditAccessPolicy, AuditForms } from './ports.ts';

export interface AuditPlanFormView {
  source: 'official' | 'provisional';
  formVersion: string | null;
}

// Which design the plan would come out with, to warn before downloading it.
export async function getAuditPlanForm(
  deps: AuditFormRequestDeps & { policy: AuditAccessPolicy; forms: AuditForms },
  input: { actor: AuditActor; auditId: string },
): Promise<Result<AuditPlanFormView, 'forbidden' | 'not_found'>> {
  const { actor, auditId } = input;
  if (!deps.policy.can(actor, 'audits:audit:read')) return err('forbidden');
  const audit = await findVisibleAudit(deps, actor, auditId);
  if (!audit) return err('not_found');
  const form = await deps.forms.describe(
    await formRequestOf(deps, actor.entityId, audit, auditPlanForm.code),
  );
  return ok({
    source: form.source,
    formVersion: form.source === 'official' ? form.formVersion : null,
  });
}
