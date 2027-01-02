import { newId } from '@app/kernel/id';
import type { PlanCriterion } from '../../domain/audit-plan.ts';
import { addChecklistItem, type AddChecklistItemInput } from '../add-checklist-item.ts';
import { changeChecklistItem, type ChangeChecklistItemInput } from '../change-checklist-item.ts';
import type { AuditActor } from '../actor.ts';
import { getChecklist } from '../get-checklist.ts';
import { moveChecklistItem, type MoveChecklistItemInput } from '../move-checklist-item.ts';
import { removeChecklistItem, type RemoveChecklistItemInput } from '../remove-checklist-item.ts';
import { plantPlanToApprove } from './plan-approval-fixture.ts';

export const article2: PlanCriterion = { regulationCode: 'LEY-87-1993', text: 'Artículo 2' };
export const manual: PlanCriterion = { regulationCode: null, text: 'Manual interno' };

/** An audit whose plan was approved with two criteria, article2 and manual, and no question yet. */
export async function plantChecklist() {
  const plan = await plantPlanToApprove();
  const { audits, lead, auditId } = plan;
  await plan.save(1, { criteria: [article2, manual] });
  await plan.approve({ revision: 2 });
  audits.store.activityEntries.length = 0;

  const content = { phase: 'plan', question: '¿Hay manual?', criterion: article2 } as const;
  const add = (overrides: Partial<AddChecklistItemInput> = {}) =>
    addChecklistItem(audits, { actor: lead, auditId, itemId: newId(), ...content, ...overrides });
  const read = async (actor: AuditActor = lead) => {
    const found = await getChecklist(audits, { actor, auditId });
    if (!found.ok) throw new Error(found.error);
    return found.value;
  };
  return {
    ...plan,
    content,
    add,
    /** Adds a question and answers its id. */
    plant: async (overrides: Partial<AddChecklistItemInput> = {}) => {
      const itemId = newId();
      const added = await add({ itemId, ...overrides });
      if (!added.ok) throw new Error(added.error);
      return itemId;
    },
    change: (itemId: string, overrides: Partial<ChangeChecklistItemInput> = {}) =>
      changeChecklistItem(audits, {
        actor: lead,
        auditId,
        itemId,
        revision: 1,
        ...content,
        ...overrides,
      }),
    move: (
      itemId: string,
      afterItemId: string | null,
      overrides: Partial<MoveChecklistItemInput> = {},
    ) => moveChecklistItem(audits, { actor: lead, auditId, itemId, afterItemId, ...overrides }),
    remove: (itemId: string, overrides: Partial<RemoveChecklistItemInput> = {}) =>
      removeChecklistItem(audits, { actor: lead, auditId, itemId, ...overrides }),
    read,
    questions: async () => (await read()).items.map((i) => i.question),
    // Approves again the version in force, with other criteria.
    reapprove: async (criteria: PlanCriterion[]) => {
      await plan.save(1, { criteria });
      const approved = await plan.approve({ revision: 2 });
      if (!approved.ok) throw new Error(approved.error);
    },
    keptItems: () => structuredClone([audits.store.checklistItems, audits.store.activityEntries]),
  };
}

export type PlantedChecklist = Awaited<ReturnType<typeof plantChecklist>>;
