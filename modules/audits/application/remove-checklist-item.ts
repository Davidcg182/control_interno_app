import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { canChangeChecklist } from '../domain/checklist.ts';
import type { AuditActor } from './actor.ts';
import type { ChangeChecklistDeps } from './add-checklist-item.ts';
import { findAuditToCheck } from './audit-access.ts';
import { recordAuditEvent } from './record-audit-event.ts';

export interface RemoveChecklistItemInput {
  actor: AuditActor;
  auditId: string;
  itemId: string;
  correlationId?: string;
}

export async function removeChecklistItem(
  deps: ChangeChecklistDeps,
  { actor, auditId, itemId, correlationId }: RemoveChecklistItemInput,
): Promise<Result<undefined, 'forbidden' | 'not_found' | 'checklist_locked'>> {
  const { entityId, userId } = actor;
  const audit = await findAuditToCheck(deps, actor, auditId);
  if (!audit.ok) return audit;
  const removed = await deps.checklists.remove(
    entityId,
    auditId,
    { itemId, changeId: newId(), userId },
    ({ completedSteps }) =>
      canChangeChecklist(completedSteps) ? ok(undefined) : err('checklist_locked'),
  );
  if (!removed.ok) return removed;
  await recordAuditEvent(
    deps,
    {
      id: removed.value.changeId,
      recordedBy: removed.value.removedBy,
      action: 'audits:checklist_item:removed',
      details: { itemId },
    },
    { entityId, auditId, correlationId },
  );
  return ok(undefined);
}
