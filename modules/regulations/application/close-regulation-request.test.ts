import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { cancelRegulationRequest } from './cancel-regulation-request.ts';
import { resolveRegulationRequest } from './resolve-regulation-request.ts';
import { plantHead, plantRequests, testOperator } from './testing/index.ts';

async function setup() {
  const planted = await plantRequests();
  const { regulations, deps, head } = planted;
  const requestId = await planted.plantRequest();
  regulations.store.activityEntries.length = 0;
  const cancel = (overrides: Partial<Parameters<typeof cancelRegulationRequest>[1]> = {}) =>
    cancelRegulationRequest(deps, { actor: head, requestId, ...overrides });
  const resolve = (overrides: Partial<Parameters<typeof resolveRegulationRequest>[1]> = {}) =>
    resolveRegulationRequest(deps, {
      actor: testOperator,
      entityId: head.entityId,
      requestId,
      outcome: 'fulfilled',
      response: 'Rige desde enero',
      ...overrides,
    });
  return { ...planted, requestId, cancel, resolve, stored: () => regulations.store.requests[0] };
}

describe('cancelRegulationRequest', () => {
  it('closes a pending one once, with one entry in its entity (CA15)', async () => {
    const s = await setup();

    expect(await s.cancel()).toEqual({
      ok: true,
      value: { requestId: s.requestId, status: 'cancelled' },
    });
    const closed = s.stored();
    expect(await s.cancel()).toMatchObject({ ok: true });

    expect(closed).toMatchObject({
      status: 'cancelled',
      closedBy: s.head.userId,
      closedAt: s.deps.now().toISOString(),
    });
    expect(closed).not.toHaveProperty('response');
    expect(s.stored()).toEqual(closed);
    expect(s.regulations.store.activityEntries).toMatchObject([
      {
        entityId: s.head.entityId,
        recordedBy: s.head.userId,
        action: 'regulations:request:cancelled',
        subject: { type: 'regulation_request', id: s.requestId },
      },
    ]);
  });

  it('does not find the request of another entity (CA4), nor an unknown one', async () => {
    const s = await setup();

    const stranger = plantHead(s.regulations);
    expect(await s.cancel({ actor: stranger })).toEqual({ ok: false, error: 'request_not_found' });
    expect(await s.cancel({ requestId: newId() })).toEqual({
      ok: false,
      error: 'request_not_found',
    });
    expect(s.stored()?.status).toBe('pending');
  });

  it('refuses one the operator answered, and who cannot ask', async () => {
    const s = await setup();
    await s.resolve();

    expect(await s.cancel()).toEqual({ ok: false, error: 'request_closed' });
    const actor = { ...s.head, capabilities: ['regulations:request:read'] };
    expect(await s.cancel({ actor })).toEqual({ ok: false, error: 'forbidden' });
  });
});

describe('resolveRegulationRequest', () => {
  it.each([
    ['fulfilled', 'regulations:request:fulfilled'],
    ['rejected', 'regulations:request:rejected'],
  ] as const)(
    'answers it as %s, with one entry in the operators entity',
    async (outcome, action) => {
      const s = await setup();

      expect(await s.resolve({ outcome, response: ' Rige desde enero ' })).toEqual({
        ok: true,
        value: { requestId: s.requestId, status: outcome },
      });
      expect(await s.resolve({ outcome })).toMatchObject({ ok: true });

      expect(s.stored()).toMatchObject({
        status: outcome,
        response: 'Rige desde enero',
        closedBy: testOperator.userId,
      });
      expect(s.regulations.store.activityEntries).toMatchObject([
        {
          entityId: testOperator.entityId,
          recordedBy: testOperator.userId,
          action,
          subject: { type: 'regulation_request', id: s.requestId },
        },
      ]);
    },
  );

  it('completes the entry a failed log left out, only for who closed it (CA15)', async () => {
    const s = await setup();
    s.regulations.activityLogFails();
    await expect(s.resolve()).rejects.toThrow('activity log down');

    const another = { ...testOperator, ...s.regulations.plantUser(testOperator.entityId) };
    expect(await s.resolve({ actor: another })).toMatchObject({ ok: true });
    expect(s.regulations.store.activityEntries).toEqual([]);
    expect(await s.resolve()).toMatchObject({ ok: true });
    expect(s.regulations.activityOf('regulations:request:fulfilled')).toHaveLength(1);
  });

  it('refuses another answer, and one the head cancelled in the meantime (CA6)', async () => {
    const s = await setup();
    await s.resolve();
    expect(await s.resolve({ response: 'Otra' })).toEqual({ ok: false, error: 'request_closed' });
    expect(await s.resolve({ outcome: 'rejected' })).toEqual({
      ok: false,
      error: 'request_closed',
    });

    const race = await setup();
    const results = await Promise.all([race.cancel(), race.resolve()]);
    expect(results.map((r) => (r.ok ? 'closed' : r.error)).sort()).toEqual([
      'closed',
      'request_closed',
    ]);
    expect(race.regulations.store.activityEntries).toHaveLength(1);
  });

  it.each([
    ['invalid_response', { response: ' ' }],
    ['invalid_response', { response: 'r'.repeat(501) }],
    ['request_not_found', { requestId: newId() }],
    ['request_not_found', { entityId: newId() }],
    [
      'forbidden',
      {
        actor: { ...testOperator, capabilities: ['regulations:access', 'regulations:source:read'] },
      },
    ],
  ])('answers %s and leaves it pending', async (error, overrides) => {
    const s = await setup();

    expect(await s.resolve(overrides)).toEqual({ ok: false, error });
    expect(s.stored()?.status).toBe('pending');
  });
});
