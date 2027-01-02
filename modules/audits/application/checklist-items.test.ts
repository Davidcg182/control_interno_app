import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { checklistLimits } from '../domain/checklist.ts';
import type { AuditActivityLog } from './ports.ts';
import {
  article2,
  manual,
  plantChecklist,
  type PlantedChecklist,
} from './testing/checklist-fixture.ts';
import { plantAuditor, plantHead } from './testing/in-memory-audits.ts';

type Changed = { ok: true } | { ok: false; error: string };
const errorOf = (result: Changed) => (result.ok ? 'ok' : result.error);

const everyChange = (list: PlantedChecklist, itemId: string) =>
  [
    ['add', (o: object) => list.add(o)],
    ['change', (o: object) => list.change(itemId, { question: 'Otra', ...o })],
    ['move', (o: object) => list.move(itemId, null, o)],
    ['remove', (o: object) => list.remove(itemId, o)],
  ] as const;

describe('who writes the checklist (CA1, CA2, CA3)', () => {
  it('is the head without taking part, the lead, a companion and an assistant', async () => {
    const list = await plantChecklist();

    for (const actor of [list.head, list.lead, list.companion, list.assistant]) {
      const own = await list.plant({ actor });
      // Somebody else's too.
      const other = await list.plant({ actor: list.lead });
      for (const itemId of [own, other]) {
        for (const [, change] of everyChange(list, itemId)) {
          expect(errorOf(await change({ actor }))).toBe('ok');
        }
      }
    }
  });

  it('is not who only reads the audit, nor who reads every audit without taking part', async () => {
    const list = await plantChecklist();
    const itemId = await list.plant();
    const without = (actor: typeof list.head, capability: string) => ({
      ...actor,
      capabilities: actor.capabilities.filter((c) => c !== capability),
    });
    const before = list.keptItems();

    for (const actor of [
      without(list.assistant, 'audits:checklist:update'),
      without(list.head, 'audits:audit:update_all'),
    ]) {
      for (const [, change] of everyChange(list, itemId)) {
        expect(errorOf(await change({ actor }))).toBe('forbidden');
      }
      expect(await list.read(actor)).toMatchObject({ canEdit: false, items: [{ id: itemId }] });
    }
    expect(list.keptItems()).toEqual(before);
  });

  it('answers the same not_found to a colleague, another entity and an unknown audit', async () => {
    const list = await plantChecklist();
    const itemId = await list.plant();
    const before = list.keptItems();

    for (const wrong of [
      { actor: plantAuditor(list.audits, { entityId: list.entityId }) },
      { actor: plantHead(list.audits) },
      { auditId: newId() },
    ]) {
      for (const [, change] of everyChange(list, itemId)) {
        expect(errorOf(await change(wrong))).toBe('not_found');
      }
    }
    expect(list.keptItems()).toEqual(before);
  });

  it('answers not_found to a question of another audit, or that never was', async () => {
    const list = await plantChecklist();
    const before = list.keptItems();

    for (const [name, change] of everyChange(list, newId())) {
      if (name !== 'add') expect(errorOf(await change({}))).toBe('not_found');
    }
    expect(list.keptItems()).toEqual(before);
  });
});

describe('the questions', () => {
  it('go to the end of their phase, with a criterion of the plan or none', async () => {
    const list = await plantChecklist();

    await list.plant({ question: 'V1', phase: 'check', criterion: null });
    await list.plant({ question: ' P1 ', criterion: manual });
    await list.plant({ question: 'P2' });

    expect((await list.read()).items).toMatchObject([
      { phase: 'plan', question: 'P1', criterion: manual, revision: 1 },
      { phase: 'plan', question: 'P2', criterion: article2 },
      { phase: 'check', question: 'V1', criterion: null },
    ]);
  });

  it('move within their phase, and change of phase to the end of the other', async () => {
    const list = await plantChecklist();
    const [a, , c] = [
      await list.plant({ question: 'a' }),
      await list.plant({ question: 'b' }),
      await list.plant({ question: 'c' }),
    ];
    await list.plant({ question: 'd', phase: 'do' });

    await list.move(c, null);
    expect(await list.questions()).toEqual(['c', 'a', 'b', 'd']);
    await list.move(c, null);
    expect(await list.questions()).toEqual(['c', 'a', 'b', 'd']);

    await list.change(a, { question: 'a', phase: 'do' });
    expect(await list.questions()).toEqual(['c', 'b', 'd', 'a']);
  });

  it('do not move after one of another phase or a removed one', async () => {
    const list = await plantChecklist();
    const a = await list.plant();
    const removed = await list.plant();
    const other = await list.plant({ phase: 'do' });
    await list.remove(removed);

    for (const after of [removed, other]) {
      expect(errorOf(await list.move(a, after))).toBe('checklist_item_changed');
    }
  });

  it('are 200 at most, without the removed ones', async () => {
    const list = await plantChecklist();
    const first = await list.plant();
    for (let i = 1; i < checklistLimits.items; i++) await list.plant();

    expect(errorOf(await list.add())).toBe('too_many_items');
    await list.remove(first);
    expect(errorOf(await list.add())).toBe('ok');
  });
});

describe('two people at once (CA5)', () => {
  it('refuses the second change of the same question and writes nothing', async () => {
    const list = await plantChecklist();
    const itemId = await list.plant();
    await list.change(itemId, { question: 'De la auxiliar', actor: list.assistant });
    const before = list.keptItems();

    expect(errorOf(await list.change(itemId, { question: 'Del líder' }))).toBe(
      'checklist_item_changed',
    );
    expect(list.keptItems()).toEqual(before);
    // Moving it is not changing it: who was writing does not lose their turn.
    await list.move(itemId, null);
    expect(errorOf(await list.change(itemId, { question: 'Del líder', revision: 2 }))).toBe('ok');
  });

  it('says a question somebody removed is no longer there', async () => {
    const list = await plantChecklist();
    const itemId = await list.plant();
    await list.remove(itemId);

    expect(errorOf(await list.change(itemId, { question: 'Otra' }))).toBe('not_found');
    expect(errorOf(await list.move(itemId, null))).toBe('not_found');
  });
});

describe('the plan behind it (CA6, CA7, CA8)', () => {
  it('locks every change while it is not approved, and the step once completed', async () => {
    const list = await plantChecklist();
    const itemId = await list.plant();
    const refuseEverything = async () => {
      const before = list.keptItems();
      for (const [, change] of everyChange(list, itemId)) {
        expect(errorOf(await change({}))).toBe('checklist_locked');
      }
      expect(list.keptItems()).toEqual(before);
    };

    await list.startVersion();
    list.audits.store.activityEntries.length = 0;
    await refuseEverything();
    const [audit] = list.audits.store.audits;
    if (audit) audit.completedSteps = 2;
    await refuseEverything();
  });

  it('gives the only criteria a question can take', async () => {
    const list = await plantChecklist();
    const itemId = await list.plant();
    const criterion = { regulationCode: null, text: 'Otro manual' };

    expect(errorOf(await list.add({ criterion }))).toBe('criterion_not_in_plan');
    expect(errorOf(await list.change(itemId, { criterion }))).toBe('criterion_not_in_plan');
  });

  it('may drop a criterion: its question stays and its text can be corrected', async () => {
    const list = await plantChecklist();
    const itemId = await list.plant();
    await list.startVersion();
    await list.reapprove([manual]);

    expect(errorOf(await list.change(itemId, { question: 'Corregida' }))).toBe('ok');
    expect((await list.read()).items).toMatchObject([
      { question: 'Corregida', criterion: article2, criterionInPlan: false },
    ]);
    expect(errorOf(await list.add({ criterion: article2 }))).toBe('criterion_not_in_plan');
  });
});

describe('repeating a request (CA9)', () => {
  it('adds one question and records it once, also after it was edited or paused', async () => {
    const list = await plantChecklist();
    const itemId = newId();

    await list.add({ itemId });
    await list.change(itemId, { question: 'Editada' });
    expect(errorOf(await list.add({ itemId }))).toBe('ok');
    await list.startVersion();
    expect(errorOf(await list.add({ itemId }))).toBe('ok');

    expect(await list.questions()).toEqual(['Editada']);
    expect(list.entries('audits:checklist_item:added')).toHaveLength(1);
  });

  it('removes once, and names who did it', async () => {
    const list = await plantChecklist();
    const itemId = await list.plant();

    expect(errorOf(await list.remove(itemId, { actor: list.assistant }))).toBe('ok');
    expect(errorOf(await list.remove(itemId))).toBe('ok');

    expect(await list.questions()).toEqual([]);
    expect(list.entries('audits:checklist_item:removed')).toMatchObject([
      { recordedBy: list.assistant.userId },
    ]);
    expect(list.audits.store.checklistItems).toHaveLength(1);
  });

  it('changes nothing, whatever revision it has', async () => {
    const list = await plantChecklist();
    const itemId = await list.plant();
    await list.change(itemId, { question: 'Otra' });

    expect(errorOf(await list.change(itemId, { question: 'Otra' }))).toBe('ok');

    expect((await list.read()).items).toMatchObject([{ revision: 2 }]);
    expect(list.entries('audits:checklist_item:updated')).toHaveLength(1);
  });
});

describe('the trace (CA13)', () => {
  it('says who and which question, never a text, and nothing of a move', async () => {
    const list = await plantChecklist();
    const correlationId = 'corr-0001';
    const itemId = await list.plant({ correlationId });
    await list.change(itemId, { question: 'Reservada', actor: list.head, correlationId });
    await list.move(itemId, null);
    await list.remove(itemId, { actor: list.companion, correlationId });

    const entry = (action: string, { userId }: { userId: string }) => ({
      id: expect.any(String) as string,
      entityId: list.entityId,
      recordedBy: userId,
      origin: 'user',
      action: `audits:checklist_item:${action}`,
      subject: { type: 'audit', id: list.auditId },
      details: { itemId },
      correlationId,
    });
    expect(list.audits.store.activityEntries).toEqual([
      entry('added', list.lead),
      entry('updated', list.head),
      entry('removed', list.companion),
    ]);
  });

  it('is completed once by a retry when the log failed', async () => {
    const list = await plantChecklist();
    const { activityLog } = list.audits;
    const down: AuditActivityLog = { record: () => Promise.reject(new Error('log down')) };
    const retried = async (request: () => Promise<Changed>) => {
      list.audits.activityLog = down;
      await expect(request()).rejects.toThrow('log down');
      list.audits.activityLog = activityLog;
      expect(errorOf(await request())).toBe('ok');
      expect(errorOf(await request())).toBe('ok');
    };
    const itemId = newId();

    await retried(() => list.add({ itemId }));
    await retried(() => list.change(itemId, { question: 'Otra' }));
    await retried(() => list.remove(itemId));

    expect(list.audits.store.activityEntries.map((e) => e.action)).toEqual([
      'audits:checklist_item:added',
      'audits:checklist_item:updated',
      'audits:checklist_item:removed',
    ]);
  });
});
