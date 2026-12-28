import { newEntityId, ownerPool, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { afterAll, describe, expect, it } from 'vitest';
import type { PendingRegulationRequest, RequestClosure } from '../application/index.ts';
import { createDrizzleRegulationRequestRepository } from './drizzle-regulation-request-repository.ts';
import { regulationRequests } from './regulations.schema.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();
const requests = createDrizzleRegulationRequestRepository(db);

afterAll(async () => {
  await close();
  await owner.end();
});

// Writable, so a test can leave an optional field out.
type Writable<T> = { -readonly [K in keyof T]: T[K] };

const pending = (
  entityId: string,
  overrides: Partial<PendingRegulationRequest> = {},
): Writable<PendingRegulationRequest> => ({
  id: newId(),
  entityId,
  kind: 'change',
  norm: 'Decreto 1083 de 2015',
  sourceCode: 'DEC-1083-2015',
  articlePrefixes: ['2.2.5', '2.2.21'],
  reason: 'Auditoría de Talento Humano',
  requestedBy: newId(),
  requestedAt: '2026-12-23T15:00:00.000Z',
  status: 'pending',
  ...overrides,
});

const closure = (overrides: Partial<RequestClosure> = {}): Writable<RequestClosure> => ({
  status: 'fulfilled',
  closureId: newId(),
  closedBy: newId(),
  closedAt: '2026-12-24T15:00:00.000Z',
  response: 'Rige desde enero',
  ...overrides,
});

describe('Drizzle regulation request repository', () => {
  it('saves a request once and closes it once', async () => {
    const entityId = newEntityId();
    const request = pending(entityId);

    expect(await requests.save(request)).toBe(true);
    expect(await requests.save({ ...request, reason: 'Otro' })).toBe(false);
    expect(await requests.find(entityId, request.id)).toEqual(request);

    const closed = closure();
    expect(await requests.close(entityId, request.id, closed)).toBe(true);
    expect(await requests.close(entityId, request.id, closure({ status: 'rejected' }))).toBe(false);
    expect(await requests.find(entityId, request.id)).toEqual({ ...request, ...closed });
  });

  it('keeps an inclusion without code and a cancellation without response', async () => {
    const entityId = newEntityId();
    const include = pending(entityId, {
      kind: 'include',
      norm: 'Ley 909 de 2004',
      articlePrefixes: [],
    });
    delete include.sourceCode;
    const cancelled = closure({ status: 'cancelled' });
    delete cancelled.response;
    await requests.save(include);
    await requests.close(entityId, include.id, cancelled);

    expect(await requests.find(entityId, include.id)).toEqual({ ...include, ...cancelled });
  });

  it('closes every pending one of an entity at once, and nothing else (CA5)', async () => {
    const [entityId, stranger] = [newEntityId(), newEntityId()];
    const [one, two, answered] = [pending(entityId), pending(entityId), pending(entityId)];
    const foreign = pending(stranger);
    for (const request of [one, two, answered, foreign]) await requests.save(request);
    const answer = closure();
    await requests.close(entityId, answered.id, answer);
    const cancelled = closure({ status: 'cancelled', response: 'Desactivación de la entidad' });

    await requests.closePending(entityId, cancelled);
    await requests.closePending(entityId, closure({ status: 'cancelled' }));

    expect(await requests.find(entityId, one.id)).toEqual({ ...one, ...cancelled });
    expect(await requests.find(entityId, two.id)).toEqual({ ...two, ...cancelled });
    expect(await requests.find(entityId, answered.id)).toEqual({ ...answered, ...answer });
    expect(await requests.find(stranger, foreign.id)).toEqual(foreign);
  });

  it('lists the 100 most recent of the entity, latest first', async () => {
    const entityId = newEntityId();
    const ids: string[] = [];
    for (let minute = 0; minute < 101; minute++) {
      const request = pending(entityId, {
        requestedAt: new Date(Date.UTC(2026, 11, 1, 0, minute)).toISOString(),
      });
      await requests.save(request);
      ids.push(request.id);
    }

    expect((await requests.list(entityId)).map((r) => r.id)).toEqual(ids.slice(1).reverse());
  });

  it('hides a request from another entity, also without a filter (CA4, RLS)', async () => {
    const [entityId, stranger] = [newEntityId(), newEntityId()];
    const request = pending(entityId);
    await requests.save(request);

    expect(await requests.find(stranger, request.id)).toBeNull();
    expect(await requests.list(stranger)).toEqual([]);
    expect(await requests.close(stranger, request.id, closure())).toBe(false);
    expect(await requests.find(entityId, request.id)).toEqual(request);
    expect(await db.select().from(regulationRequests)).toEqual([]);
  });

  it('lets only one of a cancellation and a resolution win when they arrive together (CA6)', async () => {
    const entityId = newEntityId();
    for (let round = 0; round < 10; round++) {
      const request = pending(entityId);
      await requests.save(request);
      const closures = [closure({ status: 'cancelled' }), closure({ status: 'fulfilled' })];

      const won = await Promise.all(
        closures.map((attempt) => requests.close(entityId, request.id, attempt)),
      );

      expect(won.filter(Boolean)).toHaveLength(1);
      expect((await requests.find(entityId, request.id))?.status).toBe(
        won[0] ? 'cancelled' : 'fulfilled',
      );
    }
  });

  it('lists the pending ones of every entity, oldest first (CA5)', async () => {
    const [one, another] = [newEntityId(), newEntityId()];
    // Before any other test's: the function answers only the 200 oldest.
    const at = (day: number) => ({ requestedAt: `2020-01-0${String(day)}T00:00:00.000Z` });
    const [first, second, third] = [
      pending(one, at(1)),
      pending(another, at(2)),
      pending(one, at(3)),
    ];
    const closed = pending(another, at(1));
    for (const request of [third, closed, second, first]) await requests.save(request);
    await requests.close(another, closed.id, closure());

    const mine = (await requests.listPending()).filter((r) => [one, another].includes(r.entityId));

    expect(mine).toEqual([first, second, third]);
  });

  it('crosses entities only through a function that answers ids', async () => {
    const { fields } = await owner.query('select * from list_pending_regulation_requests()');

    expect(fields.map((f) => f.name)).toEqual(['entity_id', 'request_id']);
  });
});
