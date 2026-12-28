import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { cancelEntityRequests } from './cancel-entity-requests.ts';
import { resolveRegulationRequest } from './resolve-regulation-request.ts';
import { plantHead, plantRequests, testOperator } from './testing/index.ts';

async function setup() {
  const planted = await plantRequests();
  const { regulations, deps, head } = planted;
  const answered = await planted.plantRequest();
  await resolveRegulationRequest(deps, {
    actor: testOperator,
    entityId: head.entityId,
    requestId: answered,
    outcome: 'fulfilled',
    response: 'Rige desde enero',
  });
  const pending = [await planted.plantRequest(), await planted.plantRequest()];
  const stranger = plantHead(regulations);
  const foreign = await planted.plantRequest({ actor: stranger });
  regulations.store.activityEntries.length = 0;
  const closureId = newId();
  const cancel = (overrides: Partial<Parameters<typeof cancelEntityRequests>[1]> = {}) =>
    cancelEntityRequests(deps, {
      actor: testOperator,
      entityId: head.entityId,
      closureId,
      ...overrides,
    });
  const stored = (id: string) => regulations.store.requests.find((r) => r.id === id);
  return { ...planted, answered, pending, foreign, closureId, cancel, stored };
}

describe('cancelEntityRequests', () => {
  it('cancels only the pending ones of the entity, with the fixed answer (CA5)', async () => {
    const s = await setup();
    const before = [s.stored(s.answered), s.stored(s.foreign)];

    expect(await s.cancel()).toEqual({ ok: true, value: undefined });

    for (const id of s.pending) {
      expect(s.stored(id)).toMatchObject({
        status: 'cancelled',
        response: 'Desactivación de la entidad',
        closedBy: testOperator.userId,
        closedAt: s.deps.now().toISOString(),
        closureId: s.closureId,
      });
    }
    expect([s.stored(s.answered), s.stored(s.foreign)]).toEqual(before);
    // The entry of the deactivation, with the same id as the closure, explains them all.
    expect(s.regulations.store.activityEntries).toEqual([]);
  });

  it('changes nothing when repeated', async () => {
    const s = await setup();
    await s.cancel();
    const after = structuredClone(s.regulations.store.requests);

    expect(await s.cancel({ closureId: newId() })).toEqual({ ok: true, value: undefined });

    expect(s.regulations.store.requests).toEqual(after);
  });

  it('forbids who may not answer requests, such as the head', async () => {
    const s = await setup();

    expect(await s.cancel({ actor: s.head })).toEqual({ ok: false, error: 'forbidden' });
    expect(s.pending.map((id) => s.stored(id)?.status)).toEqual(['pending', 'pending']);
  });
});
