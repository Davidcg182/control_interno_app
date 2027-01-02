import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { getChecklist } from './get-checklist.ts';
import { article2, manual, plantChecklist } from './testing/checklist-fixture.ts';
import { plantAuditor, plantHead } from './testing/in-memory-audits.ts';

describe('reading the checklist of an audit', () => {
  it('has the criteria of the plan, and who last changed each question and when', async () => {
    const list = await plantChecklist();
    expect(await list.read()).toEqual({
      status: 'available',
      canEdit: true,
      criteria: [article2, manual],
      items: [],
    });
    const itemId = await list.plant();
    await list.change(itemId, { question: 'Otra', criterion: null, actor: list.assistant });
    const displayName = list.audits.store.members.find(
      (m) => m.userId === list.assistant.userId,
    )?.displayName;

    expect((await list.read()).items).toEqual([
      {
        id: itemId,
        phase: 'plan',
        question: 'Otra',
        criterion: null,
        criterionInPlan: null,
        revision: 2,
        lastChange: { displayName, at: new Date('2026-12-12T15:00:00Z') },
      },
    ]);
    list.audits.disableMember(list.assistant.userId);
    expect((await list.read()).items[0]?.lastChange.displayName).toBeNull();
  });

  it('is paused and read-only while the plan is not approved, and marks no criterion (CA6)', async () => {
    const list = await plantChecklist();
    await list.plant();
    expect((await list.read()).items[0]?.criterionInPlan).toBe(true);

    await list.startVersion();

    expect(await list.read()).toMatchObject({
      status: 'locked',
      canEdit: false,
      criteria: [],
      items: [{ criterion: article2, criterionInPlan: null }],
    });
    await list.reapprove([{ ...article2, text: 'Artículo 2.' }]);
    expect(await list.read()).toMatchObject({
      status: 'available',
      canEdit: true,
      items: [{ criterion: article2, criterionInPlan: false }],
    });
  });

  it('is only for who sees the audit (CA3)', async () => {
    const list = await plantChecklist();
    const errorFor = async (overrides: object) => {
      const found = await getChecklist(list.audits, {
        actor: list.lead,
        auditId: list.auditId,
        ...overrides,
      });
      return found.ok ? 'ok' : found.error;
    };

    const colleague = plantAuditor(list.audits, { entityId: list.entityId });
    for (const wrong of [
      { actor: colleague },
      { actor: plantHead(list.audits) },
      { auditId: newId() },
    ]) {
      expect(await errorFor(wrong)).toBe('not_found');
    }
    const actor = { ...list.lead, capabilities: ['audits:access', 'audits:checklist:update'] };
    expect(await errorFor({ actor })).toBe('forbidden');
  });
});
