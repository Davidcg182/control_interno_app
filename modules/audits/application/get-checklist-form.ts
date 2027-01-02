import { err, ok, type Result } from '@app/kernel/result';
import { checklistForm } from '../domain/checklist-form.ts';
import type { AuditActor } from './actor.ts';
import { findVisibleAudit } from './audit-access.ts';
import { type AuditFormRequestDeps, formRequestOf } from './audit-form-request.ts';
import type { AuditAccessPolicy, AuditForms } from './ports.ts';

export interface ChecklistFormView {
  source: 'official' | 'provisional';
  formVersion: string | null;
}

// Which design the checklist would come out with, to warn before downloading it.
export async function getChecklistForm(
  deps: AuditFormRequestDeps & { policy: AuditAccessPolicy; forms: AuditForms },
  input: { actor: AuditActor; auditId: string },
): Promise<Result<ChecklistFormView, 'forbidden' | 'not_found'>> {
  const { actor, auditId } = input;
  if (!deps.policy.can(actor, 'audits:audit:read')) return err('forbidden');
  const audit = await findVisibleAudit(deps, actor, auditId);
  if (!audit) return err('not_found');
  const form = await deps.forms.describe(
    await formRequestOf(deps, actor.entityId, audit, checklistForm.code),
  );
  return ok({
    source: form.source,
    formVersion: form.source === 'official' ? form.formVersion : null,
  });
}
