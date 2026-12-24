import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import type { CreateRegulationRequestInput } from './create-regulation-request.ts';
import { plantRequests, testGuide, testSources } from './testing/index.ts';

describe('createRegulationRequest', () => {
  it('stores what the head asks about a norm in force, with one activity entry (CA3, CA15)', async () => {
    const { regulations, deps, head, request } = await plantRequests();
    const requestId = newId();

    const created = await request({
      requestId,
      requested: { kind: 'change', code: 'LEY-87-1993', articlePrefixes: ['12.', '5'] },
      reason: '  Auditoría de Talento Humano  ',
      correlationId: 'c-1',
    });

    expect(created).toEqual({ ok: true, value: { requestId } });
    expect(regulations.store.requests).toEqual([
      {
        id: requestId,
        entityId: head.entityId,
        kind: 'change',
        norm: 'Ley 87 de 1993',
        sourceCode: 'LEY-87-1993',
        articlePrefixes: ['5', '12'],
        reason: 'Auditoría de Talento Humano',
        requestedBy: head.userId,
        requestedAt: deps.now().toISOString(),
        status: 'pending',
      },
    ]);
    expect(regulations.store.activityEntries).toEqual([
      {
        id: requestId,
        entityId: head.entityId,
        recordedBy: head.userId,
        origin: 'user',
        action: 'regulations:request:created',
        subject: { type: 'regulation_request', id: requestId },
        correlationId: 'c-1',
      },
    ]);
  });

  it('asks to include a norm by its name, and to remove one in force', async () => {
    const { regulations, request } = await plantRequests();

    await request({ requested: { kind: 'include', norm: ' Ley 909 de 2004 ' } });
    await request({ requested: { kind: 'remove', code: testGuide.code } });

    expect(regulations.store.requests).toMatchObject([
      { kind: 'include', norm: 'Ley 909 de 2004', articlePrefixes: [] },
      { kind: 'remove', norm: testGuide.title, sourceCode: testGuide.code, articlePrefixes: [] },
    ]);
    expect(regulations.store.requests[0]).not.toHaveProperty('sourceCode');
  });

  it('repeats a request once, even after the norm was retired, completing its entry', async () => {
    const { regulations, deps, request } = await plantRequests();
    const requestId = newId();
    regulations.activityLogFails();
    await expect(request({ requestId })).rejects.toThrow('activity log down');
    const [source] = regulations.store.sources;
    await deps.corpus.saveRetirement({
      sourceId: source?.id ?? '',
      retiredFrom: '2026-12-10',
      retiredBy: 'Operador',
      note: 'Derogada',
    });
    deps.today = () => '2026-12-10';

    expect(await request({ requestId })).toEqual({ ok: true, value: { requestId } });
    expect(regulations.store.requests).toHaveLength(1);
    expect(regulations.activityOf('regulations:request:created')).toHaveLength(1);
  });

  const ley87 = testSources.ley87.code;
  it.each<[string, string, Partial<CreateRegulationRequestInput>]>([
    [
      'a decree without approval',
      'regulation_not_in_force',
      { requested: { kind: 'remove', code: testSources.dec1083.code } },
    ],
    [
      'an unknown code',
      'regulation_not_in_force',
      { requested: { kind: 'change', code: 'LEY-1-2000' } },
    ],
    ['an empty name', 'invalid_norm', { requested: { kind: 'include', norm: '  ' } }],
    ['a long name', 'invalid_norm', { requested: { kind: 'include', norm: 'n'.repeat(201) } }],
    [
      'an article that is not a number',
      'invalid_article_prefix',
      { requested: { kind: 'change', code: ley87, articlePrefixes: ['art. 5'] } },
    ],
    [
      'the articles of a guide',
      'invalid_article_prefix',
      { requested: { kind: 'change', code: testGuide.code, articlePrefixes: ['5'] } },
    ],
    ['no reason', 'invalid_reason', { reason: ' ' }],
    ['a long reason', 'invalid_reason', { reason: 'r'.repeat(501) }],
  ])('refuses %s, storing nothing', async (_case, error, overrides) => {
    const { regulations, request } = await plantRequests();

    expect(await request(overrides)).toEqual({ ok: false, error });
    expect(regulations.store.requests).toEqual([]);
    expect(regulations.store.activityEntries).toEqual([]);
  });

  it('refuses who cannot ask (CA1)', async () => {
    const { regulations, head, request } = await plantRequests();

    const actor = { ...head, capabilities: ['regulations:access'] };
    expect(await request({ actor })).toEqual({ ok: false, error: 'forbidden' });
    expect(regulations.store.requests).toEqual([]);
  });
});
