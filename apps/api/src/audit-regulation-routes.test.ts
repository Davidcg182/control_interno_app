import { auditRegulationsSchema } from '@app/audits/contracts';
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
  const cookie = await signIn('sub-ana');
  await plantHeadUser(platform, ana.entityId, 'sub-jefe');
  const created = await app.inject({
    method: 'POST',
    url: '/api/audits',
    headers: {
      origin: publicOrigin,
      cookie: await signIn('sub-jefe'),
      'idempotency-key': newId(),
    },
    payload: { title: 'Auditoría al proceso de contratación', leadUserId: ana.userId },
  });
  const auditId = created.json<{ id: string }>().id;
  return { app, platform, auditStore, signIn, ana, cookie, auditId };
}

type Setup = Awaited<ReturnType<typeof setup>>;

const put = (
  s: Setup,
  codes: unknown,
  options: { cookie?: string; origin?: string; auditId?: string } = {},
) =>
  s.app.inject({
    method: 'PUT',
    url: `/api/audits/${options.auditId ?? s.auditId}/regulations`,
    headers: { origin: options.origin ?? publicOrigin, cookie: options.cookie ?? s.cookie },
    payload: { codes },
  });

const get = (s: Setup, options: { cookie?: string; auditId?: string } = {}) =>
  s.app.inject({
    method: 'GET',
    url: `/api/audits/${options.auditId ?? s.auditId}/regulations`,
    headers: { cookie: options.cookie ?? s.cookie },
  });

async function signInAs(
  s: Setup,
  subject: string,
  capabilities: string[],
  entityId = s.ana.entityId,
) {
  const role = await createRole(
    { roles: s.platform.roles, catalogs: testCatalogs },
    { entityId, name: `Rol ${subject}`, capabilities },
  );
  if (!role.ok) throw new Error(role.error);
  const user = await registerUser(
    { users: s.platform.users, roles: s.platform.roles },
    { entityId, displayName: subject, issuer: testIssuer, subject, roleId: role.value.roleId },
  );
  if (!user.ok) throw new Error(user.error);
  return s.signIn(subject);
}

describe('PUT /api/audits/:auditId/regulations', () => {
  it('saves the chosen norms, records the change once and answers the choice (CA7)', async () => {
    const s = await setup();

    const response = await put(s, ['LEY-87-1993', 'DEC-1083-2015']);
    await put(s, ['DEC-1083-2015', 'LEY-87-1993']);

    expect(response.statusCode).toBe(200);
    expect(auditRegulationsSchema.parse(response.json())).toMatchObject({
      selected: ['DEC-1083-2015', 'LEY-87-1993'],
    });
    expect(
      s.platform.store.activityEntries.filter(
        (e) => e.action === 'audits:audit:regulations_updated',
      ),
    ).toEqual([
      expect.objectContaining({
        recordedBy: s.ana.userId,
        subject: { type: 'audit', id: s.auditId },
        correlationId: response.headers['x-correlation-id'],
      }),
    ]);
  });

  it('answers 400 unknown_regulation_codes with the codes it rejects, and saves nothing', async () => {
    const s = await setup();

    const response = await put(s, ['LEY-87-1993', 'LEY-1-1900']);

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      status: 400,
      code: 'unknown_regulation_codes',
      codes: ['LEY-1-1900'],
    });
    expect(s.auditStore.selections).toEqual([]);
  });

  it.each([
    ['repeated codes', ['LEY-87-1993', 'LEY-87-1993']],
    ['a malformed code', ['ley 87']],
    ['more than 50 codes', Array.from({ length: 51 }, (_, i) => `LEY-${String(i + 1)}-2000`)],
    ['no list', 'LEY-87-1993'],
  ])('answers 400 validation_failed to %s', async (_case, codes) => {
    const s = await setup();

    const response = await put(s, codes);

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'validation_failed' });
  });

  it('answers 401 without a session, 403 from another origin and 403 without audits:audit:update', async () => {
    const s = await setup();
    const reader = await signInAs(s, 'sub-lectura', ['audits:access', 'audits:audit:read']);

    expect((await put(s, [], { cookie: '' })).statusCode).toBe(401);
    expect((await put(s, [], { origin: 'https://evil.example' })).json()).toMatchObject({
      status: 403,
      code: 'forbidden_origin',
    });
    expect((await put(s, [], { cookie: reader })).json()).toMatchObject({
      status: 403,
      code: 'forbidden',
    });
    expect(s.auditStore.selections).toEqual([]);
  });

  it('answers 404 to a user who does not take part, to another entity and to an unknown audit', async () => {
    const s = await setup();
    const capabilities = ['audits:access', 'audits:audit:read', 'audits:audit:update'];
    const colleague = await signInAs(s, 'sub-colega', capabilities);
    const outsider = await signInAs(
      s,
      'sub-otra',
      capabilities,
      (await plantActiveUser(s.platform, 'B', 'sub-b')).entityId,
    );

    for (const response of [
      await put(s, [], { cookie: colleague }),
      await put(s, [], { cookie: outsider }),
      await put(s, [], { auditId: newId() }),
    ]) {
      expect(response.statusCode).toBe(404);
      expect(response.json()).toMatchObject({ code: 'not_found' });
    }
    expect(s.auditStore.selections).toEqual([]);
  });
});

describe('GET /api/audits/:auditId/regulations', () => {
  it('answers the chosen norms and the available ones (CA7)', async () => {
    const s = await setup();
    await put(s, ['LEY-87-1993']);

    const response = await get(s);

    expect(response.statusCode).toBe(200);
    expect(auditRegulationsSchema.parse(response.json())).toEqual({
      selected: ['LEY-87-1993'],
      available: [
        { code: 'DEC-1083-2015', title: 'Decreto 1083 de 2015' },
        { code: 'LEY-1474-2011', title: 'Ley 1474 de 2011' },
        { code: 'LEY-87-1993', title: 'Ley 87 de 1993' },
      ],
    });
  });

  it('answers 403 without audits:audit:read, 404 to a non-participant and 400 to an id that is not a UUID', async () => {
    const s = await setup();
    const noRead = await signInAs(s, 'sub-sin-lectura', ['audits:access']);
    const colleague = await signInAs(s, 'sub-colega', ['audits:access', 'audits:audit:read']);

    expect((await get(s, { cookie: noRead })).statusCode).toBe(403);
    expect((await get(s, { cookie: colleague })).statusCode).toBe(404);
    expect((await get(s, { auditId: 'abc' })).json()).toMatchObject({ code: 'validation_failed' });
  });
});
