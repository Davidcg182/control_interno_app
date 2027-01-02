import { err, type Result } from '@app/kernel/result';
import { canChangeChecklist, moveItem } from '../domain/checklist.ts';
import type { AuditActor } from './actor.ts';
import { findAuditToCheck } from './audit-access.ts';
import type { AuditAccessPolicy, AuditRepository, ChecklistRepository } from './ports.ts';

export interface MoveChecklistItemInput {
  actor: AuditActor;
  auditId: string;
  itemId: string;
  // The one it goes after, in its phase; null puts it first.
  afterItemId: string | null;
}

// Leaves no trace in the activity log: no content changes, and every tap would be an entry.
export async function moveChecklistItem(
  deps: { audits: AuditRepository; checklists: ChecklistRepository; policy: AuditAccessPolicy },
  { actor, auditId, itemId, afterItemId }: MoveChecklistItemInput,
): Promise<
  Result<undefined, 'forbidden' | 'not_found' | 'checklist_locked' | 'checklist_item_changed'>
> {
  const audit = await findAuditToCheck(deps, actor, auditId);
  if (!audit.ok) return audit;
  return deps.checklists.move<'checklist_locked' | 'checklist_item_changed'>(
    actor.entityId,
    auditId,
    itemId,
    (ids, { completedSteps }) =>
      canChangeChecklist(completedSteps)
        ? moveItem(ids, itemId, afterItemId)
        : err('checklist_locked'),
  );
}
