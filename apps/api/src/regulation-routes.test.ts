import { Writable } from 'node:stream';
import { newId } from '@app/kernel/id';
import { startSession } from '@app/platform/application';
import { createTeamFixture, testIssuer } from '@app/platform/application/testing';
import { approveCorpusVersion } from '@app/regulations/application';
import {
  plantCandidates,
  regulationText,
  testOperator,
  testSources,
} from '@app/regulations/application/testing';
import {
  entityRegulationRequestsSchema,
  pendingRegulationRequestsSchema,
  regulationsInForceSchema,
} from '@app/regulations/contracts';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { type App, buildApp } from './app.ts';
import { createFakeIdentityProvider } from './identity/testing/fake-identity-provider.ts';
import { inMemoryDeps } from './testing/in-memory-deps.ts';

const publicOrigin = 'https://control-interno.test';
const base = '/api/regulations';
const law = testSources.ley87;
const opened: App[] = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map((app) => app.close()));
});

type Method = 'GET' | 'POST' | 'PUT';
interface SendOptions {
  cookie?: string;
  key?: string;
  origin?: string;
  payload?: object;
}

async function setup() {
  const team = createTeamFixture();
  const logs: string[] = [];
  const { deps, regulations } = inMemoryDeps(team.platform, team.clock.now, team.mailer.mailer);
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
  const { versions } = await plantCandidates(
    { ley87: regulationText({ '5': ['Campo.'], '12': ['Funciones.'] }) },
    regulations,
  );
  await approveCorpusVersion(regulations.deps, {
    actor: testOperator,
    versionId: versions['ley87'] ?? '',
    effectiveFrom: '2026-12-09',
    note: 'Nota del operador',
  });
  await team.plantOperator();
  const entityId = await team.plantTeamEntity('Itagüí');
  for (const [role, subject] of [
    ['Jefe de Control', 'jefe'],
    ['Auditor', 'auditor'],
    ['Auxiliar', 'auxiliar'],
  ] as const) {
    await team.plantMember(entityId, role, subject);
  }
  await team.plantMember(await team.plantTeamEntity('Envigado'), 'Jefe de Control', 'otro-jefe');
  const signIn = async (subject: string) => {
    const started = await startSession(team.deps, { issuer: testIssuer, subject });
    if (!started.ok) throw new Error(started.error);
    return `__Host-session=${started.value.token}`;
  };
  const headCookie = await signIn('jefe');
  const sendTo = (method: Method, url: string, options: SendOptions = {}) =>
    app.inject({
      method,
      url,
      headers: {
        origin: options.origin ?? publicOrigin,
        cookie: options.cookie ?? headCookie,
        ...(options.key === undefined ? {} : { 'idempotency-key': options.key }),
      },
      ...(options.payload === undefined ? {} : { payload: options.payload }),
    });
  const send = (method: Method, url: string, options?: SendOptions) =>
    sendTo(method, `${base}${url}`, options);
  const ask = (payload: object = change, key = newId(), options: SendOptions = {}) =>
    send('POST', '/requests', { key, payload, ...options });
  const mine = async (cookie = headCookie) =>
    entityRegulationRequestsSchema.parse((await send('GET', '/requests', { cookie })).json())
      .requests;
  const operatorCookie = await signIn('operador');
  const operator = (method: Method, url: string, options: SendOptions = {}) =>
    sendTo(method, `/api/operator/regulations${url}`, { cookie: operatorCookie, ...options });
  const activity = () =>
    team.platform.store.activityEntries.filter((e) => e.action.startsWith('regulations:request'));
  return { entityId, regulations, logs, signIn, send, ask, mine, operator, activity };
}

const change = {
  kind: 'change',
  code: law.code,
  articlePrefixes: ['5'],
  reason: 'Motivo reservado',
};
const problem = (response: LightMyRequestResponse) => [
  response.statusCode,
  response.json<{ code: string }>().code,
];

const routes: [Method, string, SendOptions][] = [
  ['GET', '', {}],
  ['GET', '/requests', {}],
  ['POST', '/requests', { payload: change }],
  ['PUT', `/requests/${newId()}/cancellation`, {}],
];

describe('who may use the regulation routes of an entity (CA1)', () => {
  it.each(routes)('%s %s: 401 without a session, 403 without the module', async (...route) => {
    const [method, url, options] = route;
    const s = await setup();
    const request = { key: newId(), ...options };

    expect(problem(await s.send(method, url, { ...request, cookie: '' }))).toEqual([
      401,
      'unauthenticated',
    ]);
    for (const subject of ['auditor', 'auxiliar']) {
      const cookie = await s.signIn(subject);
      expect(problem(await s.send(method, url, { ...request, cookie }))).toEqual([
        403,
        'forbidden',
      ]);
    }
  });

  it('refuses another origin, and a request without its key', async () => {
    const s = await setup();
    const origin = 'https://evil.example';

    expect(problem(await s.ask(change, newId(), { origin }))).toEqual([403, 'forbidden_origin']);
    expect(problem(await s.send('PUT', `/requests/${newId()}/cancellation`, { origin }))).toEqual([
      403,
      'forbidden_origin',
    ]);
    expect(problem(await s.send('POST', '/requests', { payload: change }))).toEqual([
      400,
      'validation_failed',
    ]);
  });
});

describe('norms in force', () => {
  it('lists them without the names nor the notes of the operator (CA1)', async () => {
    const s = await setup();

    const response = await s.send('GET', '');

    expect(regulationsInForceSchema.parse(response.json())).toEqual({
      regulations: [
        {
          code: law.code,
          title: law.title,
          kind: 'law',
          url: law.url,
          articlePrefixes: [],
          effectiveFrom: '2026-12-09',
        },
      ],
    });
    expect(response.body).not.toContain('Nota del operador');
    expect(response.body).not.toContain(testOperator.displayName);
  });
});

describe('requests', () => {
  it('creates one with 201, once although repeated, and never logs its reason (CA3, CA15)', async () => {
    const s = await setup();
    const key = newId();

    const created = await s.ask(change, key);
    const retried = await s.ask(change, key);

    const { requestId } = created.json<{ requestId: string }>();
    expect([created.statusCode, retried.statusCode, retried.json()]).toEqual([
      201,
      201,
      { requestId },
    ]);
    expect(await s.mine()).toMatchObject([
      { id: requestId, kind: 'change', norm: law.title, status: 'pending' },
    ]);
    expect(s.activity()).toMatchObject([
      { action: 'regulations:request:created', entityId: s.entityId },
    ]);
    expect(s.logs.join('')).not.toContain('Motivo reservado');
    expect(problem(await s.ask({ ...change, reason: 'Otro' }, key))).toEqual([
      422,
      'idempotency_key_reused',
    ]);
  });

  it('asks to include or remove a norm', async () => {
    const s = await setup();

    const include = await s.ask({ kind: 'include', norm: 'Ley 909 de 2004', reason: 'Nómina' });
    const remove = await s.ask({ kind: 'remove', code: law.code, reason: 'Ya no aplica' });

    expect([include.statusCode, remove.statusCode]).toEqual([201, 201]);
    expect((await s.mine()).map((r) => r.kind).sort()).toEqual(['include', 'remove']);
  });

  it.each([
    ['no reason', { ...change, reason: ' ' }],
    ['another kind', { ...change, kind: 'delete' }],
    ['no code', { kind: 'change', reason: 'x' }],
    ['an article that is not a number', { ...change, articlePrefixes: ['art. 5'] }],
    ['too many articles', { ...change, articlePrefixes: Array.from({ length: 21 }, String) }],
  ])('refuses %s with 400', async (_case, payload) => {
    const s = await setup();

    expect(problem(await s.ask(payload))).toEqual([400, 'validation_failed']);
    expect(await s.mine()).toEqual([]);
  });

  it('answers 409 for a norm not in force, and 429 for too many in a minute', async () => {
    const s = await setup();
    expect(problem(await s.ask({ ...change, code: 'LEY-1-1900' }))).toEqual([
      409,
      'regulation_not_in_force',
    ]);

    const more: number[] = [];
    for (let i = 0; i < 10; i++) more.push((await s.ask()).statusCode);
    expect(more).toEqual([...Array<number>(9).fill(201), 429]);
  });

  it('cancels its own, and not that of another entity (CA4)', async () => {
    const s = await setup();
    const { requestId } = (await s.ask()).json<{ requestId: string }>();
    const url = `/requests/${requestId}/cancellation`;
    const cookie = await s.signIn('otro-jefe');

    expect(await s.mine(cookie)).toEqual([]);
    expect(problem(await s.send('PUT', url, { cookie }))).toEqual([404, 'not_found']);
    const cancelled = await s.send('PUT', url);
    expect([cancelled.statusCode, cancelled.json()]).toEqual([
      200,
      { requestId, status: 'cancelled' },
    ]);
    expect((await s.send('PUT', url)).statusCode).toBe(200);
    expect(problem(await s.send('PUT', '/requests/x/cancellation'))).toEqual([
      400,
      'validation_failed',
    ]);
  });
});

describe('the operator answers the requests of every entity (CA5)', () => {
  const answer = { outcome: 'rejected', response: 'Respuesta reservada' };

  it('lists the pending ones with the entity and not the person, and answers once', async () => {
    const s = await setup();
    const { requestId } = (await s.ask()).json<{ requestId: string }>();
    await s.ask(change, newId(), { cookie: await s.signIn('otro-jefe') });
    const pending = async () =>
      pendingRegulationRequestsSchema.parse((await s.operator('GET', '/requests')).json()).requests;
    const url = `/requests/${s.entityId}/${requestId}/resolution`;

    const listed = await pending();
    expect(listed.map((r) => r.entityName)).toEqual(['Itagüí', 'Envigado']);
    expect(listed[0]).not.toHaveProperty('requestedBy');

    const resolved = await s.operator('PUT', url, { payload: answer });
    expect([resolved.statusCode, resolved.json()]).toEqual([
      200,
      { requestId, status: 'rejected' },
    ]);
    expect((await s.operator('PUT', url, { payload: answer })).statusCode).toBe(200);
    expect(await pending()).toHaveLength(1);
    expect(s.activity().filter((e) => e.action === 'regulations:request:rejected')).toHaveLength(1);

    const [mine] = await s.mine();
    expect(mine).toMatchObject({ status: 'rejected', response: 'Respuesta reservada' });
    expect(mine).not.toHaveProperty('closedBy');
    expect(problem(await s.send('PUT', `/requests/${requestId}/cancellation`))).toEqual([
      409,
      'request_closed',
    ]);
    expect(s.logs.join('')).not.toContain('Respuesta reservada');
  });

  it('answers 409 for one already cancelled, 404 for an unknown one, 400 for a bad answer', async () => {
    const s = await setup();
    const { requestId } = (await s.ask()).json<{ requestId: string }>();
    const url = `/requests/${s.entityId}/${requestId}/resolution`;
    const resolve = (target: string, payload: object = answer) =>
      s.operator('PUT', target, { payload });

    expect(problem(await resolve(url, { ...answer, response: '' }))).toEqual([
      400,
      'validation_failed',
    ]);
    expect(problem(await resolve(url, { ...answer, outcome: 'cancelled' }))).toEqual([
      400,
      'validation_failed',
    ]);
    expect(problem(await resolve(`/requests/${newId()}/${requestId}/resolution`))).toEqual([
      404,
      'not_found',
    ]);
    await s.send('PUT', `/requests/${requestId}/cancellation`);
    expect(problem(await resolve(url))).toEqual([409, 'request_closed']);
  });
});
