import { type Database, withEntityContext } from '@app/database/client';
import { err, ok } from '@app/kernel/result';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { ChecklistRepository, ChecklistState, PdcaPhase } from '../application/index.ts';
import { lastPlanOf } from './audit-plan-rows.ts';
import { checklistItems } from './audits.schema.ts';
import { lockAudit, type Transaction } from './lock-audit.ts';

const everyOf = (entityId: string, auditId: string) =>
  and(eq(checklistItems.entityId, entityId), eq(checklistItems.auditId, auditId));
const liveOf = (entityId: string, auditId: string) =>
  and(everyOf(entityId, auditId), isNull(checklistItems.removedAt));
const itemOf = (entityId: string, auditId: string, itemId: string) =>
  and(everyOf(entityId, auditId), eq(checklistItems.id, itemId));

const columns = {
  id: checklistItems.id,
  phase: checklistItems.phase,
  question: checklistItems.question,
  criterion: checklistItems.criterion,
  revision: checklistItems.revision,
  createdBy: checklistItems.createdBy,
  updatedBy: checklistItems.updatedBy,
  updatedAt: checklistItems.updatedAt,
  lastChangeId: checklistItems.lastChangeId,
};

// Undefined when the entity has no such audit.
const lockedState = async (
  tx: Transaction,
  entityId: string,
  auditId: string,
): Promise<ChecklistState | undefined> => {
  const locked = await lockAudit(tx, entityId, auditId);
  if (!locked) return undefined;
  const plan = await lastPlanOf(tx, entityId, auditId);
  return { completedSteps: locked.completedSteps, criteria: plan?.content.criteria ?? [] };
};

const endOf = async (tx: Transaction, entityId: string, auditId: string, phase: PdcaPhase) => {
  const [last] = await tx
    .select({ next: sql<number>`coalesce(max(${checklistItems.position}) + 1, 0)` })
    .from(checklistItems)
    .where(and(liveOf(entityId, auditId), eq(checklistItems.phase, phase)));
  return last?.next ?? 0;
};

export function createDrizzleChecklistRepository(db: Database): ChecklistRepository {
  return {
    list: (entityId, auditId) =>
      withEntityContext(db, entityId, (tx) =>
        tx
          .select(columns)
          .from(checklistItems)
          .where(liveOf(entityId, auditId))
          .orderBy(asc(checklistItems.phase), asc(checklistItems.position), asc(checklistItems.id)),
      ),
    add: (entityId, auditId, { itemId, userId }, decide) =>
      withEntityContext(db, entityId, async (tx) => {
        const state = await lockedState(tx, entityId, auditId);
        if (!state) return err('not_found');
        const [added] = await tx
          .select({ createdBy: checklistItems.createdBy })
          .from(checklistItems)
          .where(itemOf(entityId, auditId, itemId));
        if (added) return ok(added);
        const itemCount = await tx.$count(checklistItems, liveOf(entityId, auditId));
        const decided = decide({ ...state, itemCount });
        if (!decided.ok) return decided;
        await tx.insert(checklistItems).values({
          ...decided.value,
          id: itemId,
          entityId,
          auditId,
          position: await endOf(tx, entityId, auditId, decided.value.phase),
          revision: 1,
          createdBy: userId,
          updatedBy: userId,
          lastChangeId: itemId,
        });
        return ok({ createdBy: userId });
      }),
    update: (entityId, auditId, { itemId, changeId, userId }, decide) =>
      withEntityContext(db, entityId, async (tx) => {
        const state = await lockedState(tx, entityId, auditId);
        if (!state) return err('not_found');
        const live = and(itemOf(entityId, auditId, itemId), isNull(checklistItems.removedAt));
        const [current] = await tx.select(columns).from(checklistItems).where(live);
        if (!current) return err('not_found');
        const decided = decide(current, state);
        if (!decided.ok) return decided;
        const { changed, revision, content } = decided.value;
        if (!changed) return ok(current);
        const [saved] = await tx
          .update(checklistItems)
          .set({
            ...content,
            revision,
            updatedBy: userId,
            updatedAt: sql`now()`,
            lastChangeId: changeId,
            ...(content.phase === current.phase
              ? {}
              : { position: await endOf(tx, entityId, auditId, content.phase) }),
          })
          .where(live)
          .returning(columns);
        if (!saved) throw new Error('A locked question disappeared');
        return ok(saved);
      }),
    move: (entityId, auditId, itemId, decide) =>
      withEntityContext(db, entityId, async (tx) => {
        const state = await lockedState(tx, entityId, auditId);
        if (!state) return err('not_found');
        const live = await tx
          .select({
            id: checklistItems.id,
            phase: checklistItems.phase,
            position: checklistItems.position,
          })
          .from(checklistItems)
          .where(liveOf(entityId, auditId))
          .orderBy(asc(checklistItems.position), asc(checklistItems.id));
        const item = live.find((i) => i.id === itemId);
        if (!item) return err('not_found');
        const phase = live.filter((i) => i.phase === item.phase);
        const decided = decide(
          phase.map((i) => i.id),
          state,
        );
        if (!decided.ok) return decided;
        const before = new Map(phase.map((i) => [i.id, i.position]));
        for (const [position, id] of decided.value.entries()) {
          if (before.get(id) === position) continue;
          await tx
            .update(checklistItems)
            .set({ position })
            .where(itemOf(entityId, auditId, id));
        }
        return ok(undefined);
      }),
    remove: (entityId, auditId, { itemId, changeId, userId }, decide) =>
      withEntityContext(db, entityId, async (tx) => {
        const state = await lockedState(tx, entityId, auditId);
        if (!state) return err('not_found');
        const [item] = await tx
          .select({ removedBy: checklistItems.removedBy, changeId: checklistItems.lastChangeId })
          .from(checklistItems)
          .where(itemOf(entityId, auditId, itemId));
        if (!item) return err('not_found');
        const decided = decide(state);
        if (!decided.ok) return decided;
        if (item.removedBy !== null) {
          return ok({ removedBy: item.removedBy, changeId: item.changeId });
        }
        await tx
          .update(checklistItems)
          .set({ removedBy: userId, removedAt: sql`now()`, lastChangeId: changeId })
          .where(itemOf(entityId, auditId, itemId));
        return ok({ removedBy: userId, changeId });
      }),
  };
}
