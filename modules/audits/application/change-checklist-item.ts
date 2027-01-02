import { newId } from '@app/kernel/id';
import { ok, type Result } from '@app/kernel/result';
import {
  changeItem,
  type ChangeItemRefusal,
  type ChecklistItemContent,
} from '../domain/checklist.ts';
import type { AuditActor } from './actor.ts';
import type { ChangeChecklistDeps } from './add-checklist-item.ts';
import { findAuditToCheck } from './audit-access.ts';
import { recordAuditEvent } from './record-audit-event.ts';

export interface ChangeChecklistItemInput extends ChecklistItemContent {
  actor: AuditActor;
  auditId: string;
  itemId: string;
  // The one that was read before writing.
  revision: number;
  correlationId?: string;
}

export async function changeChecklistItem(
  deps: ChangeChecklistDeps,
  input: ChangeChecklistItemInput,
): Promise<Result<undefined, 'forbidden' | 'not_found' | ChangeItemRefusal>> {
  const { actor, auditId, itemId, revision, phase, question, criterion, correlationId } = input;
  const { entityId, userId } = actor;
  const audit = await findAuditToCheck(deps, actor, auditId);
  if (!audit.ok) return audit;
  const changed = await deps.checklists.update(
    entityId,
    auditId,
    { itemId, changeId: newId(), userId },
    (current, state) => changeItem(current, { revision, phase, question, criterion }, state),
  );
  if (!changed.ok) return changed;
  const { lastChangeId, updatedBy } = changed.value;
  // Also without a change: if the log failed the last time, this is the retry that completes it.
  await recordAuditEvent(
    deps,
    {
      id: lastChangeId,
      recordedBy: updatedBy,
      action:
        lastChangeId === itemId ? 'audits:checklist_item:added' : 'audits:checklist_item:updated',
      details: { itemId },
    },
    { entityId, auditId, correlationId },
  );
  return ok(undefined);
}
