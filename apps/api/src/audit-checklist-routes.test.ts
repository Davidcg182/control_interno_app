import { Writable } from 'node:stream';
import { addAuditParticipant, completeStep, reopenStep } from '@app/audits/application';
import { completePlan } from '@app/audits/application/testing';
import { checklistLimits, checklistSchema } from '@app/audits/contracts';
import { newId } from '@app/kernel/id';
import { createRole, registerUser, startSession } from '@app/platform/application';
import {
  createInMemoryPlatform,
  fakeClock,
  plantActiveUser,
  plantHeadUser,
  testCatalogs,
  testIssuer,
} from '@app/platform/application/testing';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { type App, buildApp } from './app.ts';
import { createFakeIdentityProvider } from './identity/testing/fake-identity-provider.ts';
import { defaultRoles } from './composition-root.ts';
import { inMemoryDeps } from './testing/in-memory-deps.ts';

const publicOrigin = 'https://control-interno.test';
const opened: App[] = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map((app) => app.close()));
});

const law87 = 'LEY-87-1993';
const article2 = { regulationCode: law87, text: 'Artículo 2' };
const question = { phase: 'plan', question: '¿Hay manual?', criterion: article2 };
const assistantCapabilities =
  defaultRoles.find((role) => role.name === 'Auxiliar')?.capabilities ?? [];

interface SendOptions {
  cookie?: string;
  origin?: string;
  auditId?: string;
  key?: string | null;
}

// An audit led by Ana, with an assistant, whose plan was approved with article2 as its criterion.
async function setup() {
  const clock = fakeClock();
  const platform = createInMemoryPlatform({ now: clock.now });
  const { deps, auditForms, auditStore, audits } = inMemoryDeps(platform, clock.now);
  const logs: string[] = [];
  const app = buildApp({
    config: { publicOrigin, cookieSecret: 's'.repeat(32), logLevel: 'info', trustProxy: false },
    identityProvider: createFakeIdentityProvider().provider,
    ...deps,
    logStream: new Writable({
      write(chunk: Buffer, _encoding, done) {
        logs.push(chunk.toString());
        done();
      },
    }),
  });
  opened.push(app);
  const signIn = async (subject: string) => {
    const started = await startSession(
      { ...platform, catalogs: testCatalogs, now: clock.now },
      { issuer: testIssuer, subject },
    );
    if (!started.ok) throw new Error(started.error);
    return `__Host-session=${started.value.token}`;
  };
  const ana = await plantActiveUser(platform, 'A', 'sub-ana');
  const { entityId } = ana;
  const head = await plantHeadUser(platform, entityId, 'sub-jefe');
  const headCookie = await signIn('sub-jefe');
  const cookie = await signIn('sub-ana');
  const created = await app.inject({
    method: 'POST',
    url: '/api/audits',
    headers: { origin: publicOrigin, cookie: headCookie, 'idempotency-key': newId() },
    payload: { title: 'Contratación', leadUserId: ana.userId },
  });
  const auditId = created.json<{ id: string }>().id;
  await app.inject({
    method: 'PATCH',
    url: `/api/audits/${auditId}/regulations`,
    headers: { origin: publicOrigin, cookie: headCookie },
    payload: { add: [law87], remove: [] },
  });
  await app.inject({
    method: 'PUT',
    url: `/api/audits/${auditId}/plan`,
    headers: { origin: publicOrigin, cookie },
    payload: { revision: 0, content: { ...completePlan, criteria: [article2] } },
  });
  await audits.updateProgress(entityId, auditId, (n) => completeStep(n, 'plan'));

  // Somebody with a role of their own who takes part in the audit, or not.
  const signInAs = async (
    subject: string,
    capabilities: readonly string[],
    { takesPart = true } = {},
  ) => {
    const role = await createRole(
      { ...platform, catalogs: testCatalogs },
      { entityId, name: subject, capabilities: [...capabilities] },
    );
    if (!role.ok) throw new Error(role.error);
    const user = await registerUser(platform, {
      entityId,
      displayName: subject,
      issuer: testIssuer,
      subject,
      roleId: role.value.roleId,
    });
    if (!user.ok) throw new Error(user.error);
    if (takesPart) {
      await deps.audits.addAuditParticipant({
        actor: {
          entityId,
          userId: head.userId,
          modules: ['audits'],
          capabilities: [
            'audits:audit:read',
            'audits:audit:read_all',
            'audits:participant:assign_all',
          ],
        },
        auditId,
        userId: user.value.userId,
      } satisfies Parameters<typeof addAuditParticipant>[1]);
    }
    return signIn(subject);
  };
  const send = (
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    payload?: object,
    options: SendOptions = {},
  ) =>
    app.inject({
      method,
      url: `/api/audits/${options.auditId ?? auditId}/checklist${path}`,
      headers: {
        ...(method === 'GET' ? {} : { origin: options.origin ?? publicOrigin }),
        cookie: options.cookie ?? cookie,
        ...(typeof options.key === 'string' ? { 'idempotency-key': options.key } : {}),
      },
      ...(payload ? { payload } : {}),
    });
  const add = (sent: object = {}, options: SendOptions = {}) =>
    send('POST', '/items', { ...question, ...sent }, { key: newId(), ...options });
  return {
    platform,
    auditForms,
    auditStore,
    logs,
    ana,
    auditId,
    headCookie,
    signIn,
    signInAs,
    send,
    add,
    read: async () => checklistSchema.parse((await send('GET', '')).json()),
    plant: async (sent: object = {}) => {
      const items = checklistSchema.parse((await add(sent)).json()).items;
      const added = items.findLast((i) => i.phase === { ...question, ...sent }.phase);
      if (!added) throw new Error('Nothing was added');
      return added.id;
    },
    change: (itemId: string, sent: object = {}, options: SendOptions = {}) =>
      send('PUT', `/items/${itemId}`, { ...question, revision: 1, ...sent }, options),
    move: (itemId: string, afterItemId: unknown, options: SendOptions = {}) =>
      send('PUT', `/items/${itemId}/position`, { afterItemId }, options),
    remove: (itemId: string, options: SendOptions = {}) =>
      send('DELETE', `/items/${itemId}`, undefined, options),
    reopenPlan: () => audits.updateProgress(entityId, auditId, (n) => reopenStep(n, 'plan')),
    entries: (action: string) => platform.store.activityEntries.filter((e) => e.action === action),
  };
}

const problem = (response: LightMyRequestResponse) => [
  response.statusCode,
  response.json<{ code: string }>().code,
];

describe('the questions of a checklist', () => {
  it('are added, changed, moved and removed, and each change answers the whole list', async () => {
    const s = await setup();
    expect((await s.send('GET', '')).json()).toEqual({
      status: 'available',
      canEdit: true,
      criteria: [article2],
      items: [],
    });

    const added = await s.add({ question: '  ¿Hay manual?  ' });
    expect(added.statusCode).toBe(201);
    const [first] = checklistSchema.parse(added.json()).items;
    expect(first).toMatchObject({
      ...question,
      revision: 1,
      criterionInPlan: true,
      lastChange: { displayName: 'sub-ana' },
    });
    const a = first?.id ?? '';
    const b = await s.plant({ question: 'b', criterion: null });

    const changed = await s.change(a, { question: 'a' }, { cookie: s.headCookie });
    expect([changed.statusCode, checklistSchema.parse(changed.json()).items]).toMatchObject([
      200,
      [{ id: a, question: 'a', revision: 2, lastChange: { displayName: 'sub-jefe' } }, { id: b }],
    ]);
    const moved = await s.move(a, b);
    expect([moved.statusCode, checklistSchema.parse(moved.json()).items]).toMatchObject([
      200,
      [{ id: b }, { id: a }],
    ]);
    const removed = await s.remove(a);
    expect([removed.statusCode, checklistSchema.parse(removed.json()).items]).toMatchObject([
      200,
      [{ id: b }],
    ]);
    expect((await s.remove(a)).statusCode).toBe(200);
    expect(s.entries('audits:checklist_item:updated')).toMatchObject([
      { details: { itemId: a }, correlationId: changed.headers['x-correlation-id'] },
    ]);
    expect(s.entries('audits:checklist_item:removed')).toHaveLength(1);
  });

  it('are written by the seeded assistant who takes part (CA1)', async () => {
    const s = await setup();
    const cookie = await s.signInAs('sub-auxiliar', assistantCapabilities);

    expect((await s.add({}, { cookie })).statusCode).toBe(201);
  });

  it('are added once by a repeated request, and its key serves no other (CA9)', async () => {
    const s = await setup();
    const key = newId();

    const first = await s.add({}, { key });
    const again = await s.add({}, { key });

    expect([again.statusCode, again.json()]).toEqual([201, first.json()]);
    expect(s.entries('audits:checklist_item:added')).toHaveLength(1);
    expect(problem(await s.add({ question: 'Otra' }, { key }))).toEqual([
      422,
      'idempotency_key_reused',
    ]);
    expect(problem(await s.add({}, { key: null }))).toEqual([400, 'validation_failed']);
  });
});

describe('what is refused', () => {
  it('is an old revision, a neighbour that left and a criterion out of the plan', async () => {
    const s = await setup();
    const itemId = await s.plant();
    await s.change(itemId, { question: 'Del Jefe' }, { cookie: s.headCookie });
    const criterion = { regulationCode: null, text: 'Otro' };

    expect(problem(await s.change(itemId, { question: 'Mía' }))).toEqual([
      409,
      'checklist_item_changed',
    ]);
    expect(problem(await s.move(itemId, newId()))).toEqual([409, 'checklist_item_changed']);
    expect(problem(await s.add({ criterion }))).toEqual([409, 'criterion_not_in_plan']);
    expect(problem(await s.change(itemId, { criterion, revision: 2 }))).toEqual([
      409,
      'criterion_not_in_plan',
    ]);
    expect((await s.read()).items).toMatchObject([{ question: 'Del Jefe' }]);
  });

  it('is every change while the plan is not approved (CA6)', async () => {
    const s = await setup();
    const itemId = await s.plant();
    await s.reopenPlan();

    for (const response of [
      await s.add(),
      await s.change(itemId, { question: 'Otra' }),
      await s.move(itemId, null),
      await s.remove(itemId),
      await s.send('POST', '/downloads', { output: 'docx' }),
    ]) {
      expect(problem(response)).toEqual([409, 'checklist_locked']);
    }
    expect(await s.read()).toMatchObject({ status: 'locked', canEdit: false, items: [{}] });
  });

  it('is one question more than the limit', async () => {
    const s = await setup();
    await s.plant();
    const [item] = s.auditStore.checklistItems;
    if (!item) throw new Error('No item');
    s.auditStore.checklistItems = Array.from({ length: checklistLimits.items }, () => ({
      ...item,
      id: newId(),
    }));

    expect(problem(await s.add())).toEqual([409, 'too_many_checklist_items']);
  });

  it.each([
    ['no question', { question: '  ' }],
    ['a question that is too long', { question: 'x'.repeat(checklistLimits.question + 1) }],
    ['a null character', { question: 'a\u0000b' }],
    ['half of a pair', { question: 'a\ud83d' }],
    ['a null character in the criterion', { criterion: { ...article2, text: 'a\u0000' } }],
    ['another phase', { phase: 'planear' }],
    ['no word about the criterion', { criterion: undefined }],
  ])('is %s, with 400', async (_case, sent) => {
    const s = await setup();
    const itemId = await s.plant();

    expect(problem(await s.add(sent))).toEqual([400, 'validation_failed']);
    expect(problem(await s.change(itemId, sent))).toEqual([400, 'validation_failed']);
    expect(s.auditStore.checklistItems).toMatchObject([question]);
  });

  it('is an id or a revision that is not one', async () => {
    const s = await setup();
    const itemId = await s.plant();

    for (const response of [
      await s.change('otra'),
      await s.change(itemId, { revision: 1.5 }),
      await s.move(itemId, 'otra'),
      await s.move(itemId, undefined),
      await s.remove('otra'),
      await s.send('GET', '', undefined, { auditId: 'otra' }),
    ]) {
      expect(problem(response)).toEqual([400, 'validation_failed']);
    }
  });
});

describe('who reaches the checklist (CA2, CA3)', () => {
  const everything = (s: Awaited<ReturnType<typeof setup>>, itemId: string) => {
    const changes = (options: SendOptions) => [
      () => s.add({}, options),
      () => s.change(itemId, { question: 'Otra' }, options),
      () => s.move(itemId, null, options),
      () => s.remove(itemId, options),
    ];
    return {
      changes,
      reads: (options: SendOptions) => [
        () => s.send('GET', '', undefined, options),
        () => s.send('GET', '/form', undefined, options),
        () => s.send('POST', '/downloads', { output: 'docx' }, options),
      ],
    };
  };

  it('reads and downloads, but does not change it, who lacks audits:checklist:update', async () => {
    const s = await setup();
    const itemId = await s.plant();
    const cookie = await s.signInAs('sub-lectura', ['audits:access', 'audits:audit:read']);
    const { changes, reads } = everything(s, itemId);

    for (const read of reads({ cookie })) expect((await read()).statusCode).toBe(200);
    for (const change of changes({ cookie })) {
      expect(problem(await change())).toEqual([403, 'forbidden']);
    }
    expect((await s.send('GET', '', undefined, { cookie })).json()).toMatchObject({
      canEdit: false,
      items: [{ id: itemId }],
    });
  });

  it('answers the same 404 to a colleague, another entity and an unknown audit', async () => {
    const s = await setup();
    const itemId = await s.plant();
    await plantActiveUser(s.platform, 'B', 'sub-otra');
    const colleague = await s.signInAs('sub-colega', assistantCapabilities, { takesPart: false });
    const { changes, reads } = everything(s, itemId);

    const bodies: string[] = [];
    for (const options of [
      { cookie: colleague },
      { cookie: await s.signIn('sub-otra') },
      { auditId: newId() },
    ]) {
      for (const request of [...changes(options), ...reads(options)]) {
        const response = await request();
        expect(problem(response)).toEqual([404, 'not_found']);
        bodies.push(JSON.stringify({ ...response.json<object>(), correlationId: null }));
      }
    }
    expect(new Set(bodies).size).toBe(1);
    for (const response of [await s.change(newId()), await s.remove(newId())]) {
      expect(problem(response)).toEqual([404, 'not_found']);
    }
  });

  it('asks for a session and the origin of the app', async () => {
    const s = await setup();
    const itemId = await s.plant();
    const { changes, reads } = everything(s, itemId);

    for (const request of [...changes({ cookie: '' }), ...reads({ cookie: '' })]) {
      expect(problem(await request())).toEqual([401, 'unauthenticated']);
    }
    for (const change of changes({ origin: 'https://evil.test' })) {
      expect(problem(await change())).toEqual([403, 'forbidden_origin']);
    }
    expect((await s.read()).items).toMatchObject([{ id: itemId, revision: 1 }]);
  });

  it('writes no text of a question in the logs, kept or refused', async () => {
    const s = await setup();
    const itemId = await s.plant({ question: 'Texto reservado' });

    await s.change(itemId, { question: 'Más reservado' });
    await s.change(itemId, { question: 'Otro reservado', revision: 1 });
    await s.change(itemId, { question: 'reservado\u0000' });

    expect(s.logs.join('')).not.toMatch(/reservado|Artículo 2/);
  });
});

describe('the document of the checklist (CA11)', () => {
  it.each([
    ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['pdf', 'application/pdf'],
  ])('comes as an attachment nobody caches: %s', async (output, contentType) => {
    const s = await setup();
    await s.plant();

    const response = await s.send('POST', '/downloads', { output });

    expect(response.statusCode).toBe(200);
    expect(response.headers).toMatchObject({
      'content-type': contentType,
      'content-disposition': `attachment; filename="FO-EM-04.${output}"`,
      'cache-control': 'no-store',
    });
    expect(response.json()).toMatchObject({
      leadAuditor: 'sub-ana',
      planItems: expect.arrayContaining([
        { startsPhase: true, question: '¿Hay manual?' },
      ]) as unknown,
    });
    expect(s.entries('audits:checklist:downloaded')).toHaveLength(1);
  });

  it('says which version it uses', async () => {
    const s = await setup();
    expect((await s.send('GET', '/form')).json()).toEqual({
      source: 'provisional',
      formVersion: null,
    });
    s.auditForms.plantVersion({
      entityId: s.ana.entityId,
      code: 'FO-EM-04',
      formVersion: '02',
      effectiveFrom: '2019-08-14',
    });

    expect((await s.send('GET', '/form')).json()).toEqual({
      source: 'official',
      formVersion: '02',
    });
  });

  it.each([
    ['busy', 503, 'reader_busy'],
    ['pdf_unavailable', 503, 'pdf_unavailable'],
    ['failed', 500, 'internal_error'],
  ] as const)('answers %s with %i %s and no detail', async (failure, status, code) => {
    const s = await setup();
    s.auditForms.store.failure = failure;

    const response = await s.send('POST', '/downloads', { output: 'pdf' });

    expect(problem(response)).toEqual([status, code]);
    expect(response.json()).not.toHaveProperty('detail');
  });

  it('takes only the two outputs, and 20 a minute', async () => {
    const s = await setup();
    expect(problem(await s.send('POST', '/downloads', { output: 'xlsx' }))).toEqual([
      400,
      'validation_failed',
    ]);

    let last = await s.send('POST', '/downloads', { output: 'docx' });
    for (let i = 0; i < 20; i++) last = await s.send('POST', '/downloads', { output: 'docx' });

    expect(last.statusCode).toBe(429);
  });
});
