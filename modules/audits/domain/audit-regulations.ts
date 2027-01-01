import { err, ok, type Result } from '@app/kernel/result';

// The national norms an audit is checked against; the entity's own documents always take part.
export const maxRegulationsPerAudit = 50;

export interface ChosenRegulation {
  readonly code: string;
  // null: chosen before authors were kept, so nobody can claim it.
  readonly addedBy: string | null;
}

export interface AuditRegulationSelection {
  readonly auditId: string;
  readonly regulations: readonly ChosenRegulation[];
}

export interface RegulationEditor {
  readonly userId: string;
  readonly editAny: boolean;
}

export interface SelectionChange {
  readonly added: readonly ChosenRegulation[];
  readonly removed: readonly string[];
}

export type SelectionRefusal =
  | 'plan_approved'
  | 'regulation_not_removable'
  | 'regulation_in_use'
  | 'regulations_required'
  | 'too_many_codes';

export const canRemoveRegulation = (
  { addedBy }: ChosenRegulation,
  { userId, editAny }: RegulationEditor,
): boolean => editAny || addedBy === userId;

// What really changes: adding a norm already chosen or removing one that is not is no change.
export function changeSelection(
  current: readonly ChosenRegulation[],
  { add, remove }: { add: readonly string[]; remove: readonly string[] },
  editor: RegulationEditor,
  // inUse: the norms its criteria refer to. Approved, its norms are part of what was signed.
  plan: { approved: boolean; inUse: readonly string[] },
): Result<SelectionChange, SelectionRefusal> {
  if (plan.approved) return err('plan_approved');
  const chosen = new Set(current.map((r) => r.code));
  const added = [...new Set(add)]
    .filter((code) => !chosen.has(code))
    .map((code) => ({ code, addedBy: editor.userId }));
  const removed = current.filter((r) => remove.includes(r.code));
  if (!removed.every((r) => canRemoveRegulation(r, editor))) return err('regulation_not_removable');
  if (removed.some((r) => plan.inUse.includes(r.code))) return err('regulation_in_use');
  const left = current.length - removed.length + added.length;
  if (left > maxRegulationsPerAudit) return err('too_many_codes');
  if (current.length > 0 && left === 0) return err('regulations_required');
  return ok({ added, removed: removed.map((r) => r.code) });
}
