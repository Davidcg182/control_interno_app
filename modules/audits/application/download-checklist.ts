import { err, type Result } from '@app/kernel/result';
import { emptyAuditPlan } from '../domain/audit-plan.ts';
import { checklistStatusOf } from '../domain/checklist.ts';
import { checklistForm } from '../domain/checklist-form.ts';
import type { AuditActor } from './actor.ts';
import { findVisibleAudit } from './audit-access.ts';
import { type AuditFormRequestDeps, formRequestOf } from './audit-form-request.ts';
import { checklistValues } from './checklist-document.ts';
import { deliverAuditForm } from './deliver-audit-form.ts';
import type {
  AuditAccessPolicy,
  AuditActivityLog,
  AuditFormFailure,
  AuditFormOutput,
  AuditForms,
  AuditRegulations,
  AuditTeamDirectory,
  ChecklistRepository,
} from './ports.ts';

export interface DownloadChecklistInput {
  actor: AuditActor;
  auditId: string;
  output: AuditFormOutput;
  correlationId?: string;
}

// Whoever sees the audit may download it, also without questions, to fill it by hand. Not while it
// is paused: its heading would come from a plan nobody has approved.
export async function downloadChecklist(
  deps: AuditFormRequestDeps & {
    checklists: ChecklistRepository;
    policy: AuditAccessPolicy;
    forms: AuditForms;
    team: AuditTeamDirectory;
    regulations: AuditRegulations;
    activityLog: AuditActivityLog;
    today: () => string;
  },
  input: DownloadChecklistInput,
): Promise<Result<Uint8Array, 'forbidden' | 'not_found' | 'checklist_locked' | AuditFormFailure>> {
  const { actor, auditId, output, correlationId } = input;
  const { entityId } = actor;
  if (!deps.policy.can(actor, 'audits:audit:read')) return err('forbidden');
  const audit = await findVisibleAudit(deps, actor, auditId);
  if (!audit) return err('not_found');
  if (checklistStatusOf(audit.completedSteps) === 'locked') return err('checklist_locked');

  const values = checklistValues({
    type: audit.type,
    participants: await deps.audits.listParticipants(entityId, auditId),
    team: await deps.team.listActive(entityId),
    available: await deps.regulations.listAvailable({ asOf: deps.today() }),
    plan: (await deps.audits.findPlan(entityId, auditId))?.content ?? emptyAuditPlan,
    items: await deps.checklists.list(entityId, auditId),
  });
  return deliverAuditForm(deps, {
    actor,
    auditId,
    request: await formRequestOf(deps, entityId, audit, checklistForm.code),
    values,
    output,
    action: 'audits:checklist:downloaded',
    correlationId,
  });
}
