import { err, ok } from '@app/kernel/result';
import { type ChecklistState, pdcaPhases } from '../../domain/checklist.ts';
import type { ChecklistItemRecord, ChecklistRepository } from '../ports.ts';

export interface StoredChecklistItem extends ChecklistItemRecord {
  entityId: string;
  auditId: string;
  position: number;
  removedBy: string | null;
}

// Behaves like the adapter: nothing of another entity or audit is found, and a removed item stays.
export function createInMemoryChecklists({
  store,
  stateOf,
  now,
}: {
  store: { checklistItems: StoredChecklistItem[] };
  stateOf: (entityId: string, auditId: string) => ChecklistState | undefined;
  now: () => Date;
}): ChecklistRepository {
  const everyOf = (entityId: string, auditId: string) =>
    store.checklistItems.filter((i) => i.entityId === entityId && i.auditId === auditId);
  const liveOf = (entityId: string, auditId: string) =>
    everyOf(entityId, auditId)
      .filter((i) => i.removedBy === null)
      .sort(
        (a, b) =>
          pdcaPhases.indexOf(a.phase) - pdcaPhases.indexOf(b.phase) || a.position - b.position,
      );
  const inPhase = (entityId: string, auditId: string, phase: StoredChecklistItem['phase']) =>
    liveOf(entityId, auditId).filter((i) => i.phase === phase);
  const endOf = (...args: Parameters<typeof inPhase>) =>
    (inPhase(...args).at(-1)?.position ?? -1) + 1;
  const replace = (itemId: string, changes: Partial<StoredChecklistItem>) => {
    store.checklistItems = store.checklistItems.map((i) =>
      i.id === itemId ? { ...i, ...changes } : i,
    );
  };
  const recordOf = (item: StoredChecklistItem): ChecklistItemRecord => {
    const { id, phase, question, criterion, revision } = item;
    const { createdBy, updatedBy, updatedAt, lastChangeId } = item;
    const change = { createdBy, updatedBy, updatedAt, lastChangeId };
    return { id, phase, question, criterion, revision, ...change };
  };

  return {
    list: (entityId, auditId) => Promise.resolve(liveOf(entityId, auditId).map(recordOf)),
    add: (entityId, auditId, { itemId, userId }, decide) => {
      const state = stateOf(entityId, auditId);
      if (!state) return Promise.resolve(err('not_found'));
      const added = everyOf(entityId, auditId).find((i) => i.id === itemId);
      if (added) return Promise.resolve(ok({ createdBy: added.createdBy }));
      const decided = decide({ ...state, itemCount: liveOf(entityId, auditId).length });
      if (!decided.ok) return Promise.resolve(decided);
      store.checklistItems.push({
        ...decided.value,
        id: itemId,
        entityId,
        auditId,
        position: endOf(entityId, auditId, decided.value.phase),
        revision: 1,
        createdBy: userId,
        updatedBy: userId,
        updatedAt: now(),
        lastChangeId: itemId,
        removedBy: null,
      });
      return Promise.resolve(ok({ createdBy: userId }));
    },
    update: (entityId, auditId, { itemId, changeId, userId }, decide) => {
      const state = stateOf(entityId, auditId);
      const current = liveOf(entityId, auditId).find((i) => i.id === itemId);
      if (!state || !current) return Promise.resolve(err('not_found'));
      const decided = decide(recordOf(current), state);
      if (!decided.ok) return Promise.resolve(decided);
      const { changed, revision, content } = decided.value;
      if (!changed) return Promise.resolve(ok(recordOf(current)));
      const saved = {
        ...current,
        ...content,
        revision,
        position:
          content.phase === current.phase
            ? current.position
            : endOf(entityId, auditId, content.phase),
        updatedBy: userId,
        updatedAt: now(),
        lastChangeId: changeId,
      };
      replace(itemId, saved);
      return Promise.resolve(ok(recordOf(saved)));
    },
    move: (entityId, auditId, itemId, decide) => {
      const state = stateOf(entityId, auditId);
      const item = liveOf(entityId, auditId).find((i) => i.id === itemId);
      if (!state || !item) return Promise.resolve(err('not_found'));
      const decided = decide(
        inPhase(entityId, auditId, item.phase).map((i) => i.id),
        state,
      );
      if (!decided.ok) return Promise.resolve(decided);
      decided.value.forEach((id, position) => {
        replace(id, { position });
      });
      return Promise.resolve(ok(undefined));
    },
    remove: (entityId, auditId, { itemId, changeId, userId }, decide) => {
      const state = stateOf(entityId, auditId);
      const item = everyOf(entityId, auditId).find((i) => i.id === itemId);
      if (!state || !item) return Promise.resolve(err('not_found'));
      const decided = decide(state);
      if (!decided.ok) return Promise.resolve(decided);
      if (item.removedBy !== null) {
        return Promise.resolve(ok({ removedBy: item.removedBy, changeId: item.lastChangeId }));
      }
      replace(itemId, { removedBy: userId, lastChangeId: changeId });
      return Promise.resolve(ok({ removedBy: userId, changeId }));
    },
  };
}
