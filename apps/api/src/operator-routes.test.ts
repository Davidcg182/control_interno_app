import { Writable } from 'node:stream';
import { newId } from '@app/kernel/id';
import { operatorEntityId, startSession } from '@app/platform/application';
import { createTeamFixture, testIssuer } from '@app/platform/application/testing';
import { actorSchema, entityListSchema, entityStatusChangeSchema } from '@app/platform/contracts';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { type App, buildApp } from './app.ts';
import { createFakeIdentityProvider } from './identity/testing/fake-identity-provider.ts';
import { inMemoryDeps } from './testing/in-memory-deps.ts';

const publicOrigin = 'https://control-interno.test';
const entitiesUrl = '/api/operator/entities';
const opened: App[] = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map((app) => app.close()));
});

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
interface SendOptions {
  cookie?: string;
  key?: string;
  origin?: string;
  payload?: object;
}

async function setup() {
  const team = createTeamFixture();
  const logs: string[] = [];
  const fakes = inMemoryDeps(
    team.platform,
    team.clock.now,
    team.mailer.mailer,
    team.identity.accounts,
  );
  const app = buildApp({
    config: { publicOrigin, cookieSecret: 's'.repeat(32), logLevel: 'info', trustProxy: false },
    identityProvider: createFakeIdentityProvider().provider,
    ...fakes.deps,
    logStream: new Writable({
      write(chunk: Buffer, _encoding, done) {
        logs.push(chunk.toString());
        done();
      },
    }),
  });
  opened.push(app);
  const operator = await team.plantOperator();
  const entityId = await team.plantTeamEntity('Itagüí');
  const head = await team.plantMember(entityId, 'Jefe de Control', 'jefe');
  await team.plantMember(entityId, 'Auditor', 'auditor');
  await team.plantMember(entityId, 'Auxiliar', 'auxiliar');
  const signIn = async (subject: string) => {
    const started = await startSession(team.deps, { issuer: testIssuer, subject });
    if (!started.ok) throw new Error(started.error);
    return `__Host-session=${started.value.token}`;
  };
  const operatorCookie = await signIn('operador');

  const send = (method: Method, url: string, options: SendOptions = {}) =>
    app.inject({
      method,
      url,
      headers: {
        origin: options.origin ?? publicOrigin,
        cookie: options.cookie ?? operatorCookie,
        ...(options.key === undefined ? {} : { 'idempotency-key': options.key }),
      },
      ...(options.payload === undefined ? {} : { payload: options.payload }),
    });
  const marta = { name: 'Marta Ruiz', email: 'marta@envigado.gov.co' };
  const inviteEntity = (body: object = {}, key = newId()) =>
    send('POST', entitiesUrl, { key, payload: { entityName: 'Envigado', ...marta, ...body } });
  const headsUrl = (id = entityId) => `${entitiesUrl}/${id}/heads`;
  const inviteHead = (body: object = {}, key = newId(), id = entityId) =>
    send('POST', headsUrl(id), { key, payload: { ...marta, ...body } });
  const statusUrl = (id = entityId) => `${entitiesUrl}/${id}/status`;
  const setStatus = (payload: object, id = entityId) => send('PUT', statusUrl(id), { payload });

  return {
    app,
    team,
    logs,
    operator,
    entityId,
    head,
    signIn,
    send,
    inviteEntity,
    inviteHead,
    headsUrl,
    setStatus,
    requestStore: fakes.regulations.store,
  };
}

const problem = (response: LightMyRequestResponse) => [
  response.statusCode,
  response.json<{ code: string }>().code,
];
const userIdOf = (response: LightMyRequestResponse) => response.json<{ userId: string }>().userId;

const anyId = newId();
const routes: [Method, string, object | undefined][] = [
  ['GET', entitiesUrl, undefined],
  ['POST', entitiesUrl, { entityName: 'Envigado', name: 'Marta', email: 'marta@envigado.gov.co' }],
  ['POST', `${entitiesUrl}/${anyId}/heads`, { name: 'Marta', email: 'marta@envigado.gov.co' }],
  ['POST', `${entitiesUrl}/${anyId}/heads/${anyId}/resend`, undefined],
  ['DELETE', `${entitiesUrl}/${anyId}/heads/${anyId}`, undefined],
  ['PUT', `${entitiesUrl}/${anyId}/status`, { status: 'deactivated' }],
];

describe('who may use the operator routes', () => {
  it.each(routes)('%s %s: 401 without a session, 403 to every entity role', async (...route) => {
    const [method, url, payload] = route;
    const s = await setup();
    const request = { key: newId(), ...(payload === undefined ? {} : { payload }) };

    expect(problem(await s.send(method, url, { ...request, cookie: '' }))).toEqual([
      401,
      'unauthenticated',
    ]);
    for (const subject of ['jefe', 'auditor', 'auxiliar']) {
      const cookie = await s.signIn(subject);
      expect(problem(await s.send(method, url, { ...request, cookie }))).toEqual([
        403,
        'forbidden',
      ]);
    }
  });

  it.each(routes.slice(1))('%s %s: 403 from another origin', async (method, url, payload) => {
    const s = await setup();
    const request = { key: newId(), ...(payload === undefined ? {} : { payload }) };

    expect(
      problem(await s.send(method, url, { ...request, origin: 'https://evil.example' })),
    ).toEqual([403, 'forbidden_origin']);
  });

  it('shows the operator their two modules, and refuses them the team and the audits', async () => {
    const s = await setup();

    const me = actorSchema.parse((await s.send('GET', '/api/me')).json());

    expect([me.entityId, me.modules]).toEqual([operatorEntityId, ['operator', 'regulations']]);
    const invitation = { name: 'Luis', email: 'luis@itagui.gov.co', roleId: newId() };
    const attempts = [
      s.send('GET', '/api/team'),
      s.send('POST', '/api/team/invitations', { key: newId(), payload: invitation }),
      s.send('PUT', `/api/team/members/${s.head.userId}/status`, {
        payload: { status: 'disabled' },
      }),
      s.send('GET', '/api/audits'),
      s.send('POST', '/api/audits', { key: newId(), payload: { title: 'Contratación' } }),
      s.send('GET', `/api/audits/${newId()}`),
    ];
    for (const response of await Promise.all(attempts)) {
      expect(problem(response)).toEqual([403, 'forbidden']);
    }
  });
});

describe('GET /api/operator/entities', () => {
  it('lists the entities with their heads, without anyone else nor the internal entity', async () => {
    const s = await setup();
    await s.inviteEntity();

    const response = await s.send('GET', entitiesUrl);

    expect(response.statusCode).toBe(200);
    const { entities } = entityListSchema.parse(response.json());
    expect(
      entities.map((e) => [e.name, e.heads.map((h) => [h.displayName, h.status, h.emailStatus])]),
    ).toEqual([
      ['Envigado', [['Marta Ruiz', 'invited', 'sent']]],
      ['Itagüí', [['jefe', 'active', null]]],
    ]);
  });
});

describe('POST /api/operator/entities', () => {
  it('creates the entity once per idempotency key', async () => {
    const s = await setup();
    const key = newId();

    const created = await s.inviteEntity({}, key);
    const retried = await s.inviteEntity({}, key);

    expect(created.statusCode).toBe(201);
    const { entityId, ...rest } = created.json<{ entityId: string }>();
    expect(rest).toEqual({ userId: entityId, emailStatus: 'sent' });
    expect(retried.json()).toEqual(created.json());
    expect(s.team.mailer.sent).toHaveLength(1);
    expect(s.team.platform.store.entities).toHaveLength(3);
    expect(problem(await s.inviteEntity({ entityName: 'Otra' }, key))).toEqual([
      422,
      'idempotency_key_reused',
    ]);
    expect(s.team.platform.store.activityEntries.at(-1)).toMatchObject({
      entityId: operatorEntityId,
      action: 'operator:entity:invited',
      correlationId: created.headers['x-correlation-id'],
    });
  });

  it('answers 409 to a registered email, without naming the entity that holds it', async () => {
    const s = await setup();

    const response = await s.inviteEntity({ email: 'jefe@itagui.gov.co' });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      code: 'email_already_registered',
      registeredSince: s.team.clock.now().toISOString(),
    });
    expect(response.body).not.toContain('Itagüí');
  });

  it.each([
    ['an empty entity name', { entityName: ' ' }],
    ['a long entity name', { entityName: 'x'.repeat(201) }],
    ['an empty name', { name: ' ' }],
    ['a bad email', { email: 'marta' }],
  ])('answers 400 to %s', async (_case, body) => {
    const s = await setup();

    expect(problem(await s.inviteEntity(body))).toEqual([400, 'validation_failed']);
  });

  it('requires the Idempotency-Key and allows ten a minute', async () => {
    const s = await setup();
    const payload = { entityName: 'Envigado', name: 'Marta', email: 'marta@envigado.gov.co' };

    expect(problem(await s.send('POST', entitiesUrl, { payload }))).toEqual([
      400,
      'validation_failed',
    ]);
    for (let i = 0; i < 9; i++) {
      expect((await s.inviteEntity({ email: `p${String(i)}@x.gov.co` })).statusCode).toBe(201);
    }
    expect(problem(await s.inviteEntity())).toEqual([429, 'rate_limited']);
  });
});

describe('the heads of an entity', () => {
  it('invites another head once per key, up to two', async () => {
    const s = await setup();
    const key = newId();

    const created = await s.inviteHead({}, key);
    const retried = await s.inviteHead({}, key);

    expect(created.statusCode).toBe(201);
    expect(created.json()).toEqual({
      entityId: s.entityId,
      userId: userIdOf(created),
      emailStatus: 'sent',
    });
    expect(retried.json()).toEqual(created.json());
    expect(problem(await s.inviteHead({ name: 'Otra' }, key))).toEqual([
      422,
      'idempotency_key_reused',
    ]);
    expect(problem(await s.inviteHead({ email: 'tercero@itagui.gov.co' }))).toEqual([
      409,
      'admin_limit_reached',
    ]);
  });

  it('does not take the same key and body for another entity', async () => {
    const s = await setup();
    const other = await s.team.plantTeamEntity('Envigado');
    const key = newId();
    await s.inviteHead({}, key);

    expect(problem(await s.inviteHead({}, key, other))).toEqual([422, 'idempotency_key_reused']);
  });

  it('answers 409 to a registered email and 400 to a bad body or id', async () => {
    const s = await setup();

    expect(problem(await s.inviteHead({ email: 'jefe@itagui.gov.co' }))).toEqual([
      409,
      'email_already_registered',
    ]);
    expect(problem(await s.inviteHead({ email: 'marta' }))).toEqual([400, 'validation_failed']);
    expect(problem(await s.inviteHead({}, newId(), 'itagui'))).toEqual([400, 'validation_failed']);
  });

  it('resends once per key, and not before 60 seconds', async () => {
    const s = await setup();
    const url = `${s.headsUrl()}/${userIdOf(await s.inviteHead())}/resend`;

    expect(problem(await s.send('POST', url, { key: newId() }))).toEqual([429, 'resend_too_soon']);
    s.team.clock.advanceMinutes(1);
    const key = newId();
    const resent = await s.send('POST', url, { key });
    const retried = await s.send('POST', url, { key });

    expect(resent.statusCode).toBe(201);
    expect(resent.json()).toMatchObject({ emailStatus: 'sent' });
    expect(retried.json()).toEqual(resent.json());
    expect(s.team.mailer.sent).toHaveLength(2);
    expect(problem(await s.send('POST', url))).toEqual([400, 'validation_failed']);
  });

  it('answers 409 to resending an expired invitation when both seats are taken', async () => {
    const s = await setup();
    const expired = userIdOf(await s.inviteHead());
    s.team.clock.advanceMinutes(8 * 24 * 60);
    const cookie = await s.signIn('operador');
    await s.send('POST', s.headsUrl(), {
      cookie,
      key: newId(),
      payload: { name: 'Juan', email: 'juan@itagui.gov.co' },
    });

    expect(
      problem(await s.send('POST', `${s.headsUrl()}/${expired}/resend`, { cookie, key: newId() })),
    ).toEqual([409, 'admin_limit_reached']);
  });

  it('revokes a pending invitation, once', async () => {
    const s = await setup();
    const url = `${s.headsUrl()}/${userIdOf(await s.inviteHead())}`;

    expect((await s.send('DELETE', url)).statusCode).toBe(204);
    expect(problem(await s.send('DELETE', url))).toEqual([404, 'not_found']);
  });

  it('revokes although the provider is down, and leaves a warning', async () => {
    const s = await setup();
    const userId = userIdOf(await s.inviteHead());
    s.team.identity.breakDown();

    expect((await s.send('DELETE', `${s.headsUrl()}/${userId}`)).statusCode).toBe(204);

    expect(s.logs.join('')).toContain('Account left open at the identity provider');
  });

  it('answers the same 404 for an unknown entity, the internal one and another one', async () => {
    const s = await setup();
    const other = await s.team.plantTeamEntity('Envigado');
    const userId = userIdOf(await s.inviteHead());
    s.team.clock.advanceMinutes(1);
    const targets = [
      [newId(), userId],
      [operatorEntityId, s.operator.userId],
      [other, userId],
      [s.entityId, s.head.userId],
    ] as const;

    for (const [entityId, target] of targets) {
      const url = `${s.headsUrl(entityId)}/${target}`;
      expect(problem(await s.send('DELETE', url))).toEqual([404, 'not_found']);
      expect(problem(await s.send('POST', `${url}/resend`, { key: newId() }))).toEqual([
        404,
        'not_found',
      ]);
    }
    for (const entityId of [newId(), operatorEntityId]) {
      const invited = await s.inviteHead({ email: 'otra@itagui.gov.co' }, newId(), entityId);
      expect(problem(invited)).toEqual([404, 'not_found']);
    }
    expect(s.team.userOf(userId)?.status).toBe('invited');
  });
});

describe('PUT /api/operator/entities/:entityId/status', () => {
  const deactivate = { status: 'deactivated', note: 'Falta de pago' };

  it('cuts an open session at its next request, and lets the head in again once active', async () => {
    const s = await setup();
    const cookie = await s.signIn('jefe');
    const asked = await s.send('POST', '/api/regulations/requests', {
      cookie,
      key: newId(),
      payload: { kind: 'include', norm: 'Ley 909 de 2004', reason: 'Talento Humano' },
    });
    expect(asked.statusCode).toBe(201);

    const response = await s.setStatus(deactivate);

    expect(response.statusCode).toBe(200);
    expect(entityStatusChangeSchema.parse(response.json())).toEqual({ accounts: 'synced' });
    expect(problem(await s.send('GET', '/api/me', { cookie }))).toEqual([401, 'unauthenticated']);
    await expect(s.signIn('jefe')).rejects.toThrow('unknown_identity');
    expect(s.requestStore.requests).toMatchObject([
      { status: 'cancelled', response: 'Desactivación de la entidad' },
    ]);

    expect((await s.setStatus({ status: 'active' })).json()).toEqual({ accounts: 'synced' });
    const back = await s.send('GET', '/api/me', { cookie: await s.signIn('jefe') });
    expect(actorSchema.parse(back.json()).userId).toBe(s.head.userId);
  });

  it('shows the state, the date and the note in the list', async () => {
    const s = await setup();
    const stateOf = async () => {
      const { entities } = entityListSchema.parse((await s.send('GET', entitiesUrl)).json());
      return entities.map(({ status, deactivation }) => ({ status, deactivation }));
    };
    expect(await stateOf()).toEqual([{ status: 'active', deactivation: null }]);

    await s.setStatus(deactivate);

    const deactivation = { at: s.team.clock.now().toISOString(), note: 'Falta de pago' };
    expect(await stateOf()).toEqual([{ status: 'deactivated', deactivation }]);
  });

  it('takes an empty note as none', async () => {
    const s = await setup();

    expect((await s.setStatus({ status: 'deactivated', note: ' ' })).statusCode).toBe(200);

    expect(s.team.platform.store.entityStatusChanges).toMatchObject([{ note: null }]);
  });

  it('answers 409 to inviting and resending while it is deactivated, but still revokes', async () => {
    const s = await setup();
    const url = `${s.headsUrl()}/${userIdOf(await s.inviteHead())}`;
    await s.setStatus(deactivate);
    s.team.clock.advanceMinutes(1);

    expect(problem(await s.inviteHead({ email: 'otra@itagui.gov.co' }))).toEqual([
      409,
      'entity_deactivated',
    ]);
    expect(problem(await s.send('POST', `${url}/resend`, { key: newId() }))).toEqual([
      409,
      'entity_deactivated',
    ]);
    expect((await s.send('DELETE', url)).statusCode).toBe(204);
  });

  it('says that the provider did not follow and leaves a warning; repeating it completes it', async () => {
    const s = await setup();
    const account = s.team.identity.plant({
      subject: 'jefe',
      email: 'jefe@itagui.gov.co',
      emailVerified: true,
    });
    s.team.identity.breakDown();

    const failed = await s.setStatus(deactivate);

    expect([failed.statusCode, failed.json()]).toEqual([200, { accounts: 'failed' }]);
    const warning = s.logs.find((line) => line.includes('Accounts of the entity out of step'));
    expect(JSON.parse(warning ?? '{}')).toMatchObject({ level: 40, entityId: s.entityId });
    s.team.identity.control.failing = [];
    expect((await s.setStatus(deactivate)).json()).toEqual({ accounts: 'synced' });
    expect(account.enabled).toBe(false);
  });

  it.each([
    ['an unknown status', { status: 'deleted' }],
    ['no status', { note: 'x' }],
    ['a long note', { status: 'deactivated', note: 'x'.repeat(501) }],
  ])('answers 400 to %s', async (_case, payload) => {
    const s = await setup();

    expect(problem(await s.setStatus(payload))).toEqual([400, 'validation_failed']);
    expect(s.team.platform.store.entityStatusChanges).toEqual([]);
  });

  it('answers 400 to a bad id and the same 404 to an unknown entity and the internal one', async () => {
    const s = await setup();

    expect(problem(await s.setStatus(deactivate, 'itagui'))).toEqual([400, 'validation_failed']);
    for (const id of [newId(), operatorEntityId]) {
      expect(problem(await s.setStatus(deactivate, id))).toEqual([404, 'not_found']);
    }
  });

  it('allows ten a minute', async () => {
    const s = await setup();
    for (let i = 0; i < 10; i++) {
      expect((await s.setStatus(deactivate)).statusCode).toBe(200);
    }

    expect(problem(await s.setStatus(deactivate))).toEqual([429, 'rate_limited']);
  });
});

it('keeps names, addresses and notes out of the logs', async () => {
  const s = await setup();
  s.team.identity.breakDown();
  await s.setStatus({ status: 'deactivated', note: 'Falta de pago' });
  s.team.identity.control.failing = [];
  await s.setStatus({ status: 'active' });
  await s.inviteEntity();
  await s.inviteHead({ email: 'pedro@itagui.gov.co' });
  await s.inviteEntity({ email: 'jefe@itagui.gov.co' });
  await s.send('GET', entitiesUrl);

  expect(s.logs.join('')).not.toMatch(/gov\.co|Marta|Envigado|Falta de pago/);
});
