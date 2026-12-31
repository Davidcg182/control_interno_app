import { Writable } from 'node:stream';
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
import { inMemoryDeps } from './testing/in-memory-deps.ts';

const publicOrigin = 'https://control-interno.test';
const opened: App[] = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map((app) => app.close()));
});

// An audit led by Ana, in an entity whose official FO-EM-03 is the version 02.
async function setup() {
  const clock = fakeClock();
  const platform = createInMemoryPlatform({ now: clock.now });
  const { deps, auditForms } = inMemoryDeps(platform, clock.now);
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
  await plantHeadUser(platform, ana.entityId, 'sub-jefe');
  const headCookie = await signIn('sub-jefe');
  const created = await app.inject({
    method: 'POST',
    url: '/api/audits',
    headers: { origin: publicOrigin, cookie: headCookie, 'idempotency-key': newId() },
    payload: { title: 'Contratación', leadUserId: ana.userId },
  });
  const auditId = created.json<{ id: string }>().id;
  auditForms.plantVersion({
    entityId: ana.entityId,
    code: 'FO-EM-03',
    formVersion: '02',
    effectiveFrom: '2019-05-21',
  });
  const cookie = await signIn('sub-ana');
  const plan = `/api/audits/${auditId}/plan`;
  return {
    platform,
    auditForms,
    logs,
    signIn,
    ana,
    download: (
      payload: object = { output: 'docx' },
      options: { cookie?: string; origin?: string; url?: string } = {},
    ) =>
      app.inject({
        method: 'POST',
        url: `${options.url ?? plan}/downloads`,
        headers: { origin: options.origin ?? publicOrigin, cookie: options.cookie ?? cookie },
        payload,
      }),
    form: (options: { cookie?: string; url?: string } = {}) =>
      app.inject({
        method: 'GET',
        url: `${options.url ?? plan}/form`,
        headers: { cookie: options.cookie ?? cookie },
      }),
  };
}

const problem = (response: LightMyRequestResponse) => [
  response.statusCode,
  response.json<{ code: string }>().code,
];

describe('POST /api/audits/:auditId/plan/downloads', () => {
  it.each([
    ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['pdf', 'application/pdf'],
  ])('gives the %s as an attachment nobody caches (CA1, CA2)', async (output, contentType) => {
    const s = await setup();

    const response = await s.download({ output });

    expect(response.statusCode).toBe(200);
    expect(response.headers).toMatchObject({
      'content-type': contentType,
      'content-disposition': `attachment; filename="FO-EM-03.${output}"`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    expect(response.json()).toMatchObject({ leadAuditor: 'sub-ana' });
    expect(s.auditForms.store.rendered.map((r) => r.output)).toEqual([output]);
  });

  it('leaves the download in the activity log with the id of the request (CA10)', async () => {
    const s = await setup();

    await s.download();

    const [entry] = s.platform.store.activityEntries.filter(
      (e) => e.action === 'audits:audit:plan_downloaded',
    );
    expect(entry).toMatchObject({ recordedBy: s.ana.userId, origin: 'user' });
    expect(s.logs.join('')).toContain(entry?.correlationId);
  });

  it.each([
    ['busy', 503, 'reader_busy'],
    ['pdf_unavailable', 503, 'pdf_unavailable'],
    ['failed', 500, 'internal_error'],
  ] as const)('answers %s with %i %s and no detail', async (failure, status, code) => {
    const s = await setup();
    s.auditForms.store.failure = failure;

    const response = await s.download({ output: 'pdf' });

    expect(problem(response)).toEqual([status, code]);
    expect(response.json()).not.toHaveProperty('detail');
  });

  it('refuses another output, a wrong id, no session and a foreign origin', async () => {
    const s = await setup();

    for (const wrong of [{ output: 'xlsx' }, {}]) {
      expect(problem(await s.download(wrong))).toEqual([400, 'validation_failed']);
    }
    const wrongId = { url: '/api/audits/no-uuid/plan' };
    expect(problem(await s.download(undefined, wrongId))).toEqual([400, 'validation_failed']);
    expect(problem(await s.download(undefined, { cookie: '' }))).toEqual([401, 'unauthenticated']);
    const foreign = await s.download(undefined, { origin: 'https://evil.test' });
    expect(foreign.statusCode).toBe(403);
    expect(s.auditForms.store.rendered).toEqual([]);
  });

  it('limits how many documents a minute may ask for', async () => {
    const s = await setup();
    for (let i = 0; i < 20; i++) await s.download();

    expect((await s.download()).statusCode).toBe(429);
  });

  it('writes no name of a person in the logs', async () => {
    const s = await setup();

    await s.download();

    expect(s.logs.join('')).not.toMatch(/sub-ana|Contratación/);
  });
});

describe('GET /api/audits/:auditId/plan/form', () => {
  it('says which version the plan would use (CA5)', async () => {
    const s = await setup();

    expect((await s.form()).json()).toEqual({ source: 'official', formVersion: '02' });
    s.auditForms.store.versions = [];
    expect((await s.form()).json()).toEqual({ source: 'provisional', formVersion: null });
  });
});

describe('who may reach the plan (CA7)', () => {
  it('answers the same 404 to a colleague, another entity and an unknown audit', async () => {
    const s = await setup();
    await plantActiveUser(s.platform, 'B', 'sub-otra');
    const colleagueRole = await createRole(
      { roles: s.platform.roles, catalogs: testCatalogs },
      {
        entityId: s.ana.entityId,
        name: 'Lectura',
        capabilities: ['audits:access', 'audits:audit:read'],
      },
    );
    if (!colleagueRole.ok) throw new Error(colleagueRole.error);
    await registerUser(s.platform, {
      entityId: s.ana.entityId,
      displayName: 'Colega',
      issuer: testIssuer,
      subject: 'sub-colega',
      roleId: colleagueRole.value.roleId,
    });
    const unknown = { url: `/api/audits/${newId()}/plan` };
    const refused = [
      { cookie: await s.signIn('sub-otra') },
      { cookie: await s.signIn('sub-colega') },
      unknown,
    ];

    for (const options of refused) {
      expect(problem(await s.download(undefined, options))).toEqual([404, 'not_found']);
      expect(problem(await s.form(options))).toEqual([404, 'not_found']);
    }
  });

  it('is forbidden without audits:audit:read', async () => {
    const s = await setup();
    const role = await createRole(
      { roles: s.platform.roles, catalogs: testCatalogs },
      { entityId: s.ana.entityId, name: 'Sin lectura', capabilities: ['audits:access'] },
    );
    if (!role.ok) throw new Error(role.error);
    await registerUser(s.platform, {
      entityId: s.ana.entityId,
      displayName: 'Sin lectura',
      issuer: testIssuer,
      subject: 'sub-nada',
      roleId: role.value.roleId,
    });
    const cookie = await s.signIn('sub-nada');

    expect(problem(await s.download(undefined, { cookie }))).toEqual([403, 'forbidden']);
    expect(problem(await s.form({ cookie }))).toEqual([403, 'forbidden']);
  });
});
