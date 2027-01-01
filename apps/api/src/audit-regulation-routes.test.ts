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
  const head = await plantHeadUser(platform, ana.entityId, 'sub-jefe');
  const headCookie = await signIn('sub-jefe');
  const created = await app.inject({
    method: 'POST',
    url: '/api/audits',
    headers: {
      origin: publicOrigin,
      cookie: headCookie,
      'idempotency-key': newId(),
    },
    payload: { title: 'Auditoría al proceso de contratación', leadUserId: ana.userId },
  });
  const auditId = created.json<{ id: string }>().id;
  return { app, platform, auditStore, signIn, ana, cookie, head, headCookie, auditId };
}

type Setup = Awaited<ReturnType<typeof setup>>;

const patch = (
  s: Setup,
  changes: { add?: unknown; remove?: unknown },
  options: { cookie?: string; origin?: string; auditId?: string } = {},
) =>
  s.app.inject({
    method: 'PATCH',
    url: `/api/audits/${options.auditId ?? s.auditId}/regulations`,
    headers: { origin: options.origin ?? publicOrigin, cookie: options.cookie ?? s.cookie },
    payload: { add: [], remove: [], ...changes },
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

const changesLogged = (s: Setup) =>
  s.platform.store.activityEntries.filter((e) => e.action === 'audits:audit:regulations_updated');

const law87 = 'LEY-87-1993';
const decree1083 = 'DEC-1083-2015';

describe('PATCH /api/audits/:auditId/regulations', () => {
  it('saves the change, records it once and answers the choice (CA10)', async () => {
    const s = await setup();

    const response = await patch(s, { add: [law87, decree1083] });
    const repeated = await patch(s, { add: [decree1083, law87] });

    expect([response.statusCode, repeated.statusCode]).toEqual([200, 200]);
    expect(auditRegulationsSchema.parse(response.json())).toMatchObject({
      selected: [
        { code: decree1083, title: 'Decreto 1083 de 2015', canRemove: true },
        { code: law87, title: 'Ley 87 de 1993', canRemove: true },
      ],
      canEdit: true,
    });
    expect(changesLogged(s)).toEqual([
      expect.objectContaining({
        recordedBy: s.ana.userId,
        subject: { type: 'audit', id: s.auditId },
        correlationId: response.headers['x-correlation-id'],
      }),
    ]);
  });

  it('lets the head remove what the auditor added, without taking part (CA3)', async () => {
    const s = await setup();
    await patch(s, { add: [law87] });

    const response = await patch(
      s,
      { add: [decree1083], remove: [law87] },
      { cookie: s.headCookie },
    );

    expect(response.statusCode).toBe(200);
    expect(auditRegulationsSchema.parse(response.json()).selected.map((r) => r.code)).toEqual([
      decree1083,
    ]);
  });

  it('answers 403 regulation_not_removable to an auditor who removes a norm of the head (CA4)', async () => {
    const s = await setup();
    await patch(s, { add: [law87] }, { cookie: s.headCookie });

    const response = await patch(s, { add: [decree1083], remove: [law87] });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ status: 403, code: 'regulation_not_removable' });
    expect(s.auditStore.selections.map((selection) => selection.regulations)).toEqual([
      [{ code: law87, addedBy: s.head.userId }],
    ]);
    expect(changesLogged(s)).toHaveLength(1);
  });

  it('answers 409 regulations_required to the removal of the last norm (CA5)', async () => {
    const s = await setup();
    await patch(s, { add: [law87] });

    const response = await patch(s, { remove: [law87] });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ status: 409, code: 'regulations_required' });
    expect(s.auditStore.selections[0]?.regulations).toHaveLength(1);
  });

  it('answers 409 regulation_in_use to the removal of a norm of a criterion, also to the head (CA6)', async () => {
    const s = await setup();
    await patch(s, { add: [law87, decree1083] });
    const plan = { url: `/api/audits/${s.auditId}/plan`, headers: { cookie: s.cookie } };
    const { content } = (await s.app.inject({ method: 'GET', ...plan })).json<{
      content: object;
    }>();
    await s.app.inject({
      method: 'PUT',
      ...plan,
      headers: { ...plan.headers, origin: publicOrigin },
      payload: {
        revision: 0,
        content: { ...content, criteria: [{ regulationCode: law87, text: 'Artículo 2' }] },
      },
    });

    for (const cookie of [s.cookie, s.headCookie]) {
      const response = await patch(s, { remove: [law87] }, { cookie });
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ status: 409, code: 'regulation_in_use' });
    }
    expect(auditRegulationsSchema.parse((await get(s)).json()).selected).toMatchObject([
      { code: decree1083, usedInCriteria: [] },
      { code: law87, usedInCriteria: [1] },
    ]);
  });

  it('answers 400 unknown_regulation_codes with the codes it rejects, and saves nothing (CA7)', async () => {
    const s = await setup();

    const response = await patch(s, { add: [law87, 'LEY-1-1900'] });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      status: 400,
      code: 'unknown_regulation_codes',
      codes: ['LEY-1-1900'],
    });
    expect(s.auditStore.selections).toEqual([]);
  });

  it.each([
    ['repeated codes', { add: [law87, law87] }],
    ['a code on both sides', { add: [law87], remove: [law87] }],
    ['a malformed code', { add: ['ley 87'] }],
    ['more than 50 codes', { add: Array.from({ length: 51 }, (_, i) => `LEY-${String(i + 1)}-1`) }],
    ['no list', { add: law87 }],
  ])('answers 400 validation_failed to %s', async (_case, changes) => {
    const s = await setup();

    const response = await patch(s, changes);

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'validation_failed' });
  });

  it('answers 400 validation_failed when the audit would pass 50 norms', async () => {
    const s = await setup();
    s.auditStore.selections.push({
      entityId: s.ana.entityId,
      auditId: s.auditId,
      regulations: Array.from({ length: 50 }, (_, i) => ({
        code: `LEY-${String(i + 1)}-2000`,
        addedBy: null,
      })),
    });

    const response = await patch(s, { add: [law87] });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'validation_failed' });
  });

  it('answers 401 without a session, 403 from another origin and 403 without audits:audit:update', async () => {
    const s = await setup();
    const reader = await signInAs(s, 'sub-lectura', ['audits:access', 'audits:audit:read']);
    const add = [law87];

    expect((await patch(s, { add }, { cookie: '' })).statusCode).toBe(401);
    expect((await patch(s, { add }, { origin: 'https://evil.example' })).json()).toMatchObject({
      status: 403,
      code: 'forbidden_origin',
    });
    expect((await patch(s, { add }, { cookie: reader })).json()).toMatchObject({
      status: 403,
      code: 'forbidden',
    });
    expect(s.auditStore.selections).toEqual([]);
  });

  it('answers 404 to a user who does not take part, to another entity and to an unknown audit (CA9)', async () => {
    const s = await setup();
    const capabilities = ['audits:access', 'audits:audit:read', 'audits:audit:update'];
    const colleague = await signInAs(s, 'sub-colega', capabilities);
    const outsider = await signInAs(
      s,
      'sub-otra',
      capabilities,
      (await plantActiveUser(s.platform, 'B', 'sub-b')).entityId,
    );

    for (const options of [{ cookie: colleague }, { cookie: outsider }, { auditId: newId() }]) {
      const response = await patch(s, { add: [law87] }, options);
      expect(response.statusCode).toBe(404);
      expect(response.json()).toMatchObject({ code: 'not_found' });
    }
    expect(s.auditStore.selections).toEqual([]);
  });

  it('answers 409 plan_approved while the plan is approved (F1-08, CA5)', async () => {
    const s = await setup();
    await patch(s, { add: [law87] });
    const audit = s.auditStore.audits[0];
    if (audit) audit.completedSteps = 1;

    for (const cookie of [s.cookie, s.headCookie]) {
      const response = await patch(s, { add: [decree1083] }, { cookie });
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ code: 'plan_approved' });
    }
    expect((await get(s)).json()).toMatchObject({ canEdit: false, planApproved: true });
  });

  it('no longer replaces the whole choice with a PUT', async () => {
    const s = await setup();

    const response = await s.app.inject({
      method: 'PUT',
      url: `/api/audits/${s.auditId}/regulations`,
      headers: { origin: publicOrigin, cookie: s.cookie },
      payload: { codes: [law87] },
    });

    expect(response.statusCode).toBe(404);
  });
});

describe('GET /api/audits/:auditId/regulations', () => {
  it('answers the chosen norms and the available ones', async () => {
    const s = await setup();
    await patch(s, { add: [law87] }, { cookie: s.headCookie });

    const response = await get(s);

    expect(response.statusCode).toBe(200);
    expect(auditRegulationsSchema.parse(response.json())).toEqual({
      selected: [{ code: law87, title: 'Ley 87 de 1993', canRemove: false, usedInCriteria: [] }],
      available: [
        { code: decree1083, title: 'Decreto 1083 de 2015' },
        { code: 'LEY-1474-2011', title: 'Ley 1474 de 2011' },
        { code: law87, title: 'Ley 87 de 1993' },
      ],
      canEdit: true,
      planApproved: false,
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
