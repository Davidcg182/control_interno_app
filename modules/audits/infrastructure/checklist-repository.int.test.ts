import { withEntityContext } from '@app/database/client';
import { newEntityId, ownerPool, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { err, ok } from '@app/kernel/result';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { Audit } from '../domain/audit.ts';
import { leadOf } from '../domain/audit-participant.ts';
import { emptyAuditPlan } from '../domain/audit-plan.ts';
import { completeStep } from '../domain/audit-steps.ts';
import {
  addItem,
  canChangeChecklist,
  changeItem,
  type ChecklistItemContent,
  moveItem,
} from '../domain/checklist.ts';
import { checklistItems } from './audits.schema.ts';
import { createDrizzleAuditRepository } from './drizzle-audit-repository.ts';
import { createDrizzleChecklistRepository } from './drizzle-checklist-repository.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();
const audits = createDrizzleAuditRepository(db);
const repository = createDrizzleChecklistRepository(db);
const manual = { regulationCode: null, text: 'Manual "interno" 🙂' };

afterAll(async () => {
  await close();
  await owner.end();
});

// An audit in its second step, whose plan has one criterion.
async function setup(entityId = newEntityId()) {
  const userId = newId();
  const audit = Audit.create({ id: newId(), entityId, title: 'Contratación' });
  if (!audit.ok) throw new Error(audit.error);
  const auditId = audit.value.id;
  await audits.create(audit.value, leadOf(audit.value, userId));
  await audits.updatePlan(entityId, auditId, { planId: newId(), changeId: newId(), userId }, () =>
    ok({
      changed: true,
      revision: 1,
      content: { ...emptyAuditPlan, criteria: [manual] },
      decisions: [],
    }),
  );
  await audits.updateProgress(entityId, auditId, (n) => completeStep(n, 'plan'));
  const content = { phase: 'plan', question: '¿Hay manual?', criterion: manual } as const;
  const add = (sent: Partial<ChecklistItemContent> = {}, itemId = newId()) =>
    repository.add(entityId, auditId, { itemId, userId }, (state) =>
      addItem({ ...content, ...sent }, state),
    );
  return {
    entityId,
    auditId,
    userId,
    content,
    add,
    plant: async (sent: Partial<ChecklistItemContent> = {}) => {
      const itemId = newId();
      const added = await add(sent, itemId);
      if (!added.ok) throw new Error(added.error);
      return itemId;
    },
    change: (itemId: string, sent: Partial<ChecklistItemContent>, revision = 1) =>
      repository.update(
        entityId,
        auditId,
        { itemId, changeId: newId(), userId },
        (current, state) => changeItem(current, { ...content, ...sent, revision }, state),
      ),
    move: (itemId: string, afterItemId: string | null) =>
      repository.move(entityId, auditId, itemId, (ids) => moveItem(ids, itemId, afterItemId)),
    remove: (itemId: string, removedBy = userId) =>
      repository.remove(entityId, auditId, { itemId, changeId: newId(), userId: removedBy }, () =>
        ok(undefined),
      ),
    list: () => repository.list(entityId, auditId),
    questions: async () =>
      (await repository.list(entityId, auditId)).map((i) => `${i.phase}:${i.question}`),
  };
}

const outcomes = (results: readonly { ok: boolean; error?: string }[]) =>
  results.map((r) => (r.ok ? 'ok' : r.error)).sort();

describe('the questions of a checklist', () => {
  it('are read back as they were written, by phase and position', async () => {
    const list = await setup();
    await list.plant({ phase: 'act', question: 'A1', criterion: null });
    await list.plant({ phase: 'check', question: 'V1' });
    await list.plant({ phase: 'do', question: 'H1' });
    const first = await list.plant({ question: 'P1\nlínea 2' });
    await list.plant({ question: 'P2' });

    expect(await list.questions()).toEqual([
      'plan:P1\nlínea 2',
      'plan:P2',
      'do:H1',
      'check:V1',
      'act:A1',
    ]);
    expect((await list.list())[0]).toEqual({
      id: first,
      phase: 'plan',
      question: 'P1\nlínea 2',
      criterion: manual,
      revision: 1,
      createdBy: list.userId,
      updatedBy: list.userId,
      updatedAt: expect.any(Date) as Date,
      lastChangeId: first,
    });
    expect((await list.list())[4]?.criterion).toBeNull();
  });

  it('take a long one, and no longer one nor an empty one, whoever writes it', async () => {
    const list = await setup();

    expect((await list.add({ question: '🙂'.repeat(500) })).ok).toBe(true);
    for (const question of ['', 'x'.repeat(1001)]) {
      await expect(
        repository.add(list.entityId, list.auditId, { itemId: newId(), userId: list.userId }, () =>
          ok({ ...list.content, question }),
        ),
      ).rejects.toMatchObject({ cause: { code: '23514' } });
    }
  });

  it('keep one row and its author when added twice, also at once and once removed (CA9)', async () => {
    const list = await setup();
    const itemId = newId();

    const added = await Promise.all([list.add({}, itemId), list.add({}, itemId)]);
    expect(added).toEqual([
      { ok: true, value: { createdBy: list.userId } },
      { ok: true, value: { createdBy: list.userId } },
    ]);
    await list.change(itemId, { question: 'Editada' });
    await list.add({}, itemId);
    expect(await list.questions()).toEqual(['plan:Editada']);

    const first = await list.remove(itemId);
    expect(await list.remove(itemId, newId())).toEqual(first);
    expect((await list.add({}, itemId)).ok).toBe(true);
    expect(await list.questions()).toEqual([]);
    const { rows } = await owner.query(
      'select removed_by, removed_at is not null as dated from checklist_items where id = $1',
      [itemId],
    );
    expect(rows).toEqual([{ removed_by: list.userId, dated: true }]);
  });

  it('go last in the phase they change to, and keep their place otherwise', async () => {
    const list = await setup();
    const a = await list.plant({ question: 'a' });
    await list.plant({ question: 'b' });
    await list.plant({ question: 'c', phase: 'do' });

    await list.change(a, { question: 'a2' });
    expect(await list.questions()).toEqual(['plan:a2', 'plan:b', 'do:c']);
    await list.change(a, { question: 'a2', phase: 'do' }, 2);
    expect(await list.questions()).toEqual(['plan:b', 'do:c', 'do:a2']);
  });
});

describe('several people at once', () => {
  it('keeps both changes to different questions (CA4)', async () => {
    const list = await setup();
    const [a, b] = [await list.plant(), await list.plant()];

    const results = await Promise.all([
      list.change(a, { question: 'De Ana' }),
      list.change(b, { question: 'De Luis' }),
    ]);

    expect(outcomes(results)).toEqual(['ok', 'ok']);
    expect(await list.questions()).toEqual(['plan:De Ana', 'plan:De Luis']);
  });

  it('keeps one of two changes to the same question (CA5)', async () => {
    const list = await setup();
    const itemId = await list.plant();

    const results = await Promise.all([
      list.change(itemId, { question: 'De Ana' }),
      list.change(itemId, { question: 'De Luis' }),
    ]);

    expect(outcomes(results)).toEqual(['checklist_item_changed', 'ok']);
    expect((await list.list())[0]).toMatchObject({
      revision: 2,
      question: results[0].ok ? 'De Ana' : 'De Luis',
    });
  });

  it('neither repeats nor loses a question when several are moved and added (CA10)', async () => {
    const list = await setup();
    const ids: string[] = [];
    for (const question of ['a', 'b', 'c', 'd']) ids.push(await list.plant({ question }));
    const [a = '', b = '', c = '', d = ''] = ids;

    await Promise.all([
      list.move(d, null),
      list.move(a, c),
      list.plant({ question: 'e' }),
      list.move(b, d),
      list.plant({ question: 'f' }),
    ]);

    const { rows } = await owner.query<{ position: number }>(
      'select position from checklist_items where audit_id = $1 order by position',
      [list.auditId],
    );
    expect(new Set(rows.map((r) => r.position)).size).toBe(6);
    const order = await list.questions();
    expect([...order].sort()).toEqual(['a', 'b', 'c', 'd', 'e', 'f'].map((q) => `plan:${q}`));
    expect(await list.questions()).toEqual(order);
    await list.move(c, null);
    expect((await list.questions())[0]).toBe('plan:c');
    // Who was writing it does not notice.
    expect((await list.list())[0]?.revision).toBe(1);
  });

  it('waits for the plan being reopened, and then changes nothing (CA6)', async () => {
    const list = await setup();
    const itemId = await list.plant();
    const reopening = await owner.connect();
    const changes = [
      () => list.add(),
      () => list.change(itemId, { question: 'Otra' }),
      () =>
        repository.move(list.entityId, list.auditId, itemId, (ids, { completedSteps }) =>
          canChangeChecklist(completedSteps) ? ok(ids) : err('checklist_locked'),
        ),
      () =>
        repository.remove(
          list.entityId,
          list.auditId,
          { itemId, changeId: newId(), userId: list.userId },
          ({ completedSteps }) =>
            canChangeChecklist(completedSteps) ? ok(undefined) : err('checklist_locked'),
        ),
    ];
    try {
      await reopening.query('begin');
      await reopening.query('update audits set completed_steps = 0 where id = $1', [list.auditId]);
      const waiting = Promise.all(changes.map((change) => change()));
      const settled = await Promise.race([
        waiting.then(() => 'done'),
        new Promise((resolve) => setTimeout(resolve, 300, 'waiting')),
      ]);
      expect(settled).toBe('waiting');
      await reopening.query('commit');
      expect(outcomes(await waiting)).toEqual(Array(4).fill('checklist_locked'));
    } finally {
      reopening.release();
    }
    expect(await list.questions()).toEqual(['plan:¿Hay manual?']);
  });
});

describe('another entity or another audit (CA3)', () => {
  const never = () => {
    throw new Error('asked about what it cannot see');
  };

  it('neither sees nor changes a question', async () => {
    const list = await setup();
    const itemId = await list.plant();
    const sibling = await setup(list.entityId);
    const other = await setup();
    const change = { itemId, changeId: newId(), userId: newId() };
    const missing = { ok: false, error: 'not_found' };

    for (const [entityId, auditId] of [
      [other.entityId, list.auditId],
      [other.entityId, other.auditId],
      [list.entityId, sibling.auditId],
    ] as const) {
      expect(await repository.list(entityId, auditId)).toEqual([]);
      expect(await repository.update(entityId, auditId, change, never)).toEqual(missing);
      expect(await repository.move(entityId, auditId, itemId, never)).toEqual(missing);
      expect(await repository.remove(entityId, auditId, change, never)).toEqual(missing);
    }
    expect(await repository.add(other.entityId, list.auditId, change, never)).toEqual(missing);
    expect(await list.questions()).toEqual(['plan:¿Hay manual?']);
  });

  it('sees and writes nothing without a filter either', async () => {
    const list = await setup();
    const itemId = await list.plant();
    const other = newEntityId();

    await withEntityContext(db, other, async (tx) => {
      expect(await tx.select().from(checklistItems)).toEqual([]);
      const changed = await tx
        .update(checklistItems)
        .set({ question: 'x' })
        .where(eq(checklistItems.id, itemId))
        .returning();
      expect(changed).toEqual([]);
    });
    const [row] = await withEntityContext(db, list.entityId, (tx) =>
      tx.select().from(checklistItems),
    );
    if (!row) throw new Error('No row');
    await expect(
      withEntityContext(db, other, (tx) =>
        tx.insert(checklistItems).values({ ...row, id: newId() }),
      ),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });
});
