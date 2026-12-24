import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import {
  listPendingRegulationRequests,
  listRegulationRequests,
} from './list-regulation-requests.ts';
import { resolveRegulationRequest } from './resolve-regulation-request.ts';
import { plantHead, plantRequests, testOperator } from './testing/index.ts';

async function setup() {
  const s = await plantRequests();
  const first = await s.plantRequest();
  s.regulations.passMinutes(1);
  const stranger = plantHead(s.regulations);
  const other = await s.plantRequest({ actor: stranger });
  s.regulations.passMinutes(1);
  const last = await s.plantRequest({ requested: { kind: 'include', norm: 'Ley 909 de 2004' } });
  const entityNames = {
    namesOf: (ids: readonly string[]) =>
      Promise.resolve(
        ids
          .filter((id) => id === s.head.entityId)
          .map((entityId) => ({ entityId, name: 'Itagüí' })),
      ),
  };
  return { ...s, deps: { ...s.deps, entityNames }, first, other, last, stranger };
}

describe('listRegulationRequests', () => {
  it('shows the head the requests of its entity, latest first, without who signed (CA4, CA5)', async () => {
    const s = await setup();
    await resolveRegulationRequest(s.deps, {
      actor: testOperator,
      entityId: s.head.entityId,
      requestId: s.first,
      outcome: 'rejected',
      response: 'Ya está cargada',
    });

    const listed = await listRegulationRequests(s.deps, { actor: s.head });

    expect(listed).toEqual({
      ok: true,
      value: [
        {
          id: s.last,
          kind: 'include',
          norm: 'Ley 909 de 2004',
          articlePrefixes: [],
          reason: 'Auditoría de Talento Humano',
          requestedAt: '2026-12-09T15:02:00.000Z',
          status: 'pending',
        },
        {
          id: s.first,
          kind: 'change',
          norm: 'Ley 87 de 1993',
          sourceCode: 'LEY-87-1993',
          articlePrefixes: ['5', '12'],
          reason: 'Auditoría de Talento Humano',
          requestedAt: '2026-12-09T15:00:00.000Z',
          status: 'rejected',
          closedAt: '2026-12-09T15:02:00.000Z',
          response: 'Ya está cargada',
        },
      ],
    });
  });

  it('refuses who cannot read them', async () => {
    const s = await setup();
    const actor = { ...s.head, capabilities: ['regulations:access'] };
    expect(await listRegulationRequests(s.deps, { actor })).toEqual({
      ok: false,
      error: 'forbidden',
    });
  });
});

describe('listPendingRegulationRequests', () => {
  it('shows the operator the pending ones of every entity, oldest first, without who asked (CA5)', async () => {
    const s = await setup();
    await resolveRegulationRequest(s.deps, {
      actor: testOperator,
      entityId: s.head.entityId,
      requestId: s.last,
      outcome: 'fulfilled',
      response: 'Lista',
    });

    const listed = await listPendingRegulationRequests(s.deps, { actor: testOperator });

    if (!listed.ok) throw new Error(listed.error);
    expect(listed.value).toEqual([
      {
        id: s.first,
        entityId: s.head.entityId,
        entityName: 'Itagüí',
        kind: 'change',
        norm: 'Ley 87 de 1993',
        sourceCode: 'LEY-87-1993',
        articlePrefixes: ['5', '12'],
        reason: 'Auditoría de Talento Humano',
        requestedAt: '2026-12-09T15:00:00.000Z',
      },
      // A name that could not be read never hides a request.
      expect.objectContaining({ id: s.other, entityName: s.stranger.entityId }),
    ]);
  });

  it('refuses a head of control', async () => {
    const s = await setup();
    const actor = { ...s.head, entityId: newId() };
    expect(await listPendingRegulationRequests(s.deps, { actor })).toEqual({
      ok: false,
      error: 'forbidden',
    });
  });
});
