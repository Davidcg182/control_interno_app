import { auditListSchema, auditSchema } from '@app/audits/contracts';
import { newId } from '@app/kernel/id';
import { createRole, registerUser, startSession } from '@app/platform/application';
import {
  createInMemoryPlatform,
  fakeClock,
  plantActiveUser,
  testCatalogs,
  testIssuer,
} from '@app/platform/application/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { type App, buildApp } from './app.ts';
import { createFakeIdentityProvider } from './identity/testing/fake-identity-provider.ts';
import { inMemoryDeps } from './testing/in-memory-deps.ts';

const publicOrigin = 'https://control-interno.test';
const opened: App[] = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map((app) => app.close()));
});

async function setup() {
  const clock = fakeClock();
  const platform = createInMemoryPlatform({ now: clock.now });
  const { deps, auditStore } = inMemoryDeps(platform, clock.now);
  const app = buildApp({
    config: { publicOrigin, cookieSecret: 's'.repeat(32), logLevel: 'warn', trustProxy: false },
    identityProvider: createFakeIdentityProvider().provider,
    ...deps,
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
  return { app, platform, auditStore, signIn, ana, cookie: await signIn('sub-ana') };
}

type Setup = Awaited<ReturnType<typeof setup>>;

const post = (
  s: Setup,
  options: { cookie?: string; key?: string | null; title?: unknown; origin?: string } = {},
) =>
  s.app.inject({
    method: 'POST',
    url: '/api/audits',
    headers: {
      origin: options.origin ?? publicOrigin,
      ...(options.cookie === undefined ? { cookie: s.cookie } : { cookie: options.cookie }),
      ...(options.key === null ? {} : { 'idempotency-key': options.key ?? newId() }),
    },
    payload: { title: options.title ?? 'Auditoría al proceso de contratación' },
  });

const get = (s: Setup, url: string, cookie = s.cookie) =>
  s.app.inject({ method: 'GET', url, headers: { cookie } });

async function signInWithout(s: Setup, capabilities: string[]) {
  const role = await createRole(
    { roles: s.platform.roles, catalogs: testCatalogs },
    { entityId: s.ana.entityId, name: 'Consulta', capabilities },
  );
  if (!role.ok) throw new Error(role.error);
  const user = await registerUser(
    { users: s.platform.users, roles: s.platform.roles },
    {
      entityId: s.ana.entityId,
      displayName: 'Consulta',
      issuer: testIssuer,
      subject: 'sub-consulta',
      roleIds: [role.value.roleId],
    },
  );
  if (!user.ok) throw new Error(user.error);
  return s.signIn('sub-consulta');
}

describe('POST /api/audits', () => {
  it('creates the audit led by the actor and records it with the correlation id of the response', async () => {
    const s = await setup();

    const response = await post(s, { title: '  Auditoría al proceso de contratación  ' });

    expect(response.statusCode).toBe(201);
    const audit = auditSchema.parse(response.json());
    expect(audit).toMatchObject({
      title: 'Auditoría al proceso de contratación',
      type: 'internal_control',
      role: 'lead_auditor',
    });
    expect(s.platform.store.activityEntries.at(-1)).toMatchObject({
      id: audit.id,
      recordedBy: s.ana.userId,
      origin: 'user',
      action: 'audits:audit:created',
      subject: { type: 'audit', id: audit.id },
      correlationId: response.headers['x-correlation-id'],
    });
  });

  it.each([
    ['without Idempotency-Key', null],
    ['with an Idempotency-Key that is not a UUID', 'retry-1'],
  ])('answers 400 %s and creates nothing', async (_case, key) => {
    const s = await setup();

    const response = await post(s, { key });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      code: 'validation_failed',
      errors: [{ field: 'headers.idempotency-key' }],
    });
    expect(s.auditStore.audits).toEqual([]);
  });

  it('answers the same audit to a retry with the same key and body', async () => {
    const s = await setup();
    const key = newId();

    const first = await post(s, { key });
    const retry = await post(s, { key });

    expect(retry.statusCode).toBe(201);
    expect(retry.json()).toEqual(first.json());
    expect(s.auditStore.audits).toHaveLength(1);
  });

  it('answers 422 to the same key with another body and creates nothing new', async () => {
    const s = await setup();
    const key = newId();
    await post(s, { key });

    const reused = await post(s, { key, title: 'Otra auditoría' });

    expect(reused.statusCode).toBe(422);
    expect(reused.json()).toMatchObject({ status: 422, code: 'idempotency_key_reused' });
    expect(s.auditStore.audits).toHaveLength(1);
  });

  it('answers 401 without a session before validating the request', async () => {
    const s = await setup();

    const response = await post(s, { cookie: '', key: null });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ code: 'unauthenticated' });
  });

  it('answers 403 to an actor without audits:audit:create and stores nothing', async () => {
    const s = await setup();
    const cookie = await signInWithout(s, ['audits:access', 'audits:audit:read']);

    const response = await post(s, { cookie });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ status: 403, code: 'forbidden' });
    expect(s.auditStore.audits).toEqual([]);
    expect(s.platform.store.idempotencyKeys).toEqual([]);
  });

  it('answers 403 forbidden_origin from another origin', async () => {
    const s = await setup();

    const response = await post(s, { origin: 'https://evil.example' });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: 'forbidden_origin' });
  });

  it.each([
    ['too short', 'ab'],
    ['too long', 'a'.repeat(201)],
    ['not a text', 42],
  ])('answers 400 to a title %s', async (_case, title) => {
    const s = await setup();

    const response = await post(s, { title });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      code: 'validation_failed',
      errors: [{ field: 'body.title' }],
    });
  });
});

describe('GET /api/audits', () => {
  it('lists the audits the actor takes part in', async () => {
    const s = await setup();
    const created = (await post(s)).json<unknown>();

    const response = await get(s, '/api/audits');

    expect(response.statusCode).toBe(200);
    expect(auditListSchema.parse(response.json())).toEqual({ audits: [created] });
  });

  it('answers 403 to an actor without audits:audit:read', async () => {
    const s = await setup();
    const cookie = await signInWithout(s, ['audits:access']);

    expect((await get(s, '/api/audits', cookie)).json()).toMatchObject({ code: 'forbidden' });
  });
});

describe('GET /api/audits/:auditId', () => {
  it('returns the audit to its participant', async () => {
    const s = await setup();
    const created = auditSchema.parse((await post(s)).json());

    const response = await get(s, `/api/audits/${created.id}`);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(created);
  });

  it('answers 400 to an id that is not a UUID', async () => {
    const s = await setup();

    const response = await get(s, '/api/audits/no-uuid');

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ errors: [{ field: 'params.auditId' }] });
  });

  it.each([
    ['an audit of another user', true],
    ['an audit that does not exist', false],
  ])('answers 404 not_found to %s', async (_case, exists) => {
    const s = await setup();
    const created = auditSchema.parse((await post(s)).json());
    const cookie = await signInWithout(s, ['audits:access', 'audits:audit:read']);

    const response = await get(s, `/api/audits/${exists ? created.id : newId()}`, cookie);

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ status: 404, code: 'not_found' });
  });
});
