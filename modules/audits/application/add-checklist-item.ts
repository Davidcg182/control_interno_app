import { ok, type Result } from '@app/kernel/result';
import { addItem, type AddItemRefusal, type ChecklistItemContent } from '../domain/checklist.ts';
import type { AuditActor } from './actor.ts';
import { findAuditToCheck } from './audit-access.ts';
import { recordAuditEvent } from './record-audit-event.ts';
import type {
  AuditAccessPolicy,
  AuditActivityLog,
  AuditRepository,
  ChecklistRepository,
} from './ports.ts';

export interface ChangeChecklistDeps {
  audits: AuditRepository;
  checklists: ChecklistRepository;
  policy: AuditAccessPolicy;
  activityLog: AuditActivityLog;
}

export interface AddChecklistItemInput extends ChecklistItemContent {
  actor: AuditActor;
  auditId: string;
  // Also the id of its activity entry, so a retry adds and records it once.
  itemId: string;
  correlationId?: string;
}

export async function addChecklistItem(
  deps: ChangeChecklistDeps,
  input: AddChecklistItemInput,
): Promise<Result<undefined, 'forbidden' | 'not_found' | AddItemRefusal>> {
  const { actor, auditId, itemId, phase, question, criterion, correlationId } = input;
  const { entityId, userId } = actor;
  const audit = await findAuditToCheck(deps, actor, auditId);
  if (!audit.ok) return audit;
  const added = await deps.checklists.add(entityId, auditId, { itemId, userId }, (state) =>
    addItem({ phase, question, criterion }, state),
  );
  if (!added.ok) return added;
  await recordAuditEvent(
    deps,
    {
      id: itemId,
      recordedBy: added.value.createdBy,
      action: 'audits:checklist_item:added',
      details: { itemId },
    },
    { entityId, auditId, correlationId },
  );
  return ok(undefined);
}
