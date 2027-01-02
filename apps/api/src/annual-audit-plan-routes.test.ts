import { Writable } from 'node:stream';
import { annualAuditPlansSchema, maxAnnualPlanBytes } from '@app/audits/contracts';
import { newId } from '@app/kernel/id';
import { createRole, registerUser, startSession } from '@app/platform/application';
import {
  createInMemoryPlatform,
  fakeClock,
  type InMemoryPlatform,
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
const root = '/api/annual-audit-plans';
const pdf = Buffer.from('%PDF-1.7 plan anual');
const reason = 'Se subió el archivo equivocado';
const opened: App[] = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map((app) => app.close()));
});

interface SendOptions {
  cookie?: string;
  key?: string | null;
  origin?: string;
  contentType?: string;
}

// 2027-01-01 03:00 UTC is still 2026 in Colombia.
async function setup(now = new Date('2026-12-02T08:00:00Z')) {
  const clock = fakeClock(now);
  const platform = createInMemoryPlatform({ now: clock.now });
  const { deps, annualPlanStore } = inMemoryDeps(platform, clock.now);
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
  const { entityId } = await plantActiveUser(platform, 'A', 'sub-ana');
  const headUser = await plantHeadUser(platform, entityId, 'sub-jefe');
  const head = await signIn('sub-jefe');
  const send = (
    method: 'GET' | 'POST' | 'PUT',
    path: string,
    { cookie = head, key, origin = publicOrigin, contentType }: SendOptions,
    payload?: object | Buffer,
  ) =>
    app.inject({
      method,
      url: `${root}${path}`,
      headers: {
        origin,
        cookie,
        ...(typeof key === 'string' ? { 'idempotency-key': key } : {}),
        ...(contentType ? { 'content-type': contentType } : {}),
      },
      ...(payload === undefined ? {} : { payload }),
    });
  return {
    platform,
    annualPlanStore,
    logs,
    entityId,
    headUserId: headUser.userId,
    auditor: await signIn('sub-ana'),
    signIn,
    list: (options: SendOptions = {}) => send('GET', '', options),
    upload: (
      { year = '2026', bytes = pdf }: { year?: string; bytes?: Buffer } = {},
      options: SendOptions = {},
    ) =>
      send(
        'POST',
        `/${year}/versions`,
        { key: newId(), contentType: 'application/pdf', ...options },
        bytes,
      ),
    annul: (versionId: string, options: SendOptions = {}, body: object = { reason }) =>
      send('PUT', `/versions/${versionId}/annulment`, options, body),
    download: (versionId: string, options: SendOptions = {}) =>
      send('GET', `/versions/${versionId}/file`, options),
  };
}

type Setup = Awaited<ReturnType<typeof setup>>;

const problem = (response: LightMyRequestResponse) => {
  const { status, code } = response.json<{ status: number; code: string }>();
  return [status, code];
};
const plansIn = (response: LightMyRequestResponse) => annualAuditPlansSchema.parse(response.json());
const statusesIn = (response: LightMyRequestResponse) =>
  plansIn(response).years.map(({ year, versions }) => [
    year,
    ...versions.map((v) => `${String(v.version)} ${v.status}`),
  ]);
const uploadedId = async (s: Setup, bytes = pdf) =>
  plansIn(await s.upload({ bytes })).years[0]?.versions[0]?.id ?? '';

async function signInWith(
  platform: InMemoryPlatform,
  s: Setup,
  entityId: string,
  capabilities: string[],
) {
  const subject = `sub-${newId()}`;
  const role = await createRole(
    { ...platform, catalogs: testCatalogs },
    { entityId, name: subject, capabilities },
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
  return s.signIn(subject);
}

describe('the annual plan over HTTP', () => {
  it('is uploaded, replaced and annulled, answering the list each time (CA1, CA2, CA3)', async () => {
    const s = await setup();
    expect((await s.list()).json()).toEqual({ years: [] });

    const first = await s.upload();
    expect(first.statusCode).toBe(201);
    expect(plansIn(first).years).toMatchObject([
      { year: 2026, versions: [{ version: 1, displayName: 'sub-jefe', annulment: null }] },
    ]);
    await s.upload({ year: '2025' });
    const replaced = await s.upload({ bytes: Buffer.from('%PDF-1.7 otro') });
    expect(statusesIn(replaced)).toEqual([
      [2026, '2 effective', '1 superseded'],
      [2025, '1 effective'],
    ]);
    const [last, earlier] = plansIn(replaced).years[0]?.versions ?? [];

    expect(problem(await s.annul(earlier?.id ?? ''))).toEqual([409, 'not_latest']);
    const annulled = await s.annul(last?.id ?? '');
    const again = await s.annul(last?.id ?? '');

    expect([annulled.statusCode, again.statusCode]).toEqual([200, 200]);
    expect(statusesIn(annulled)[0]).toEqual([2026, '2 annulled', '1 effective']);
    expect(again.json()).toEqual(annulled.json());
    expect((await s.list()).json()).toEqual(annulled.json());
  });

  it('keeps one version and one entry for the same key (CA8)', async () => {
    const s = await setup();
    const key = newId();

    const first = await s.upload({}, { key });
    const again = await s.upload({}, { key });

    expect(again.json()).toEqual(first.json());
    expect(s.annualPlanStore.versions).toHaveLength(1);
    const entries = s.platform.store.activityEntries.filter((e) =>
      e.action.startsWith('audits:annual_plan:'),
    );
    expect(entries).toMatchObject([
      {
        recordedBy: s.headUserId,
        subject: { type: 'annual_audit_plan_version', id: s.annualPlanStore.versions[0]?.plan.id },
        correlationId: first.headers['x-correlation-id'],
      },
    ]);
    for (const other of [{ bytes: Buffer.from('%PDF-1.7 otro') }, { year: '2025' }]) {
      expect(problem(await s.upload(other, { key }))).toEqual([422, 'idempotency_key_reused']);
    }
  });

  it('is downloaded as it came, without opening inside the app (CA4)', async () => {
    const s = await setup();

    const response = await s.download(await uploadedId(s));

    expect(response.statusCode).toBe(200);
    expect(response.rawPayload).toEqual(pdf);
    expect(response.headers).toMatchObject({
      'content-type': 'application/pdf',
      'content-disposition': 'attachment; filename="plan-anual-2026-v1.pdf"',
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
    });
  });

  it('refuses what is not a PDF of up to 20 MB of a valid year (CA5)', async () => {
    const s = await setup();

    expect(problem(await s.upload({ bytes: Buffer.from('PK word') }))).toEqual([400, 'not_a_pdf']);
    expect((await s.upload({}, { contentType: 'image/png' })).statusCode).toBe(415);
    expect(problem(await s.upload({ bytes: Buffer.alloc(maxAnnualPlanBytes + 1) }))).toEqual([
      413,
      'payload_too_large',
    ]);
    for (const year of ['1999', '2028', 'abcd', '20261']) {
      expect(problem(await s.upload({ year }))).toEqual([400, 'validation_failed']);
    }
    expect(s.annualPlanStore.versions).toEqual([]);
  });

  it('counts the year in Colombia, not in UTC (CA5)', async () => {
    const s = await setup(new Date('2027-01-01T03:00:00Z'));

    expect(problem(await s.upload({ year: '2028' }))).toEqual([400, 'validation_failed']);
    expect((await s.upload({ year: '2027' })).statusCode).toBe(201);
  });

  it('asks for a reason of 10 to 500 characters, which never reaches the logs (CA3, CA10)', async () => {
    const s = await setup();
    const id = await uploadedId(s);

    for (const body of [{}, { reason: 'corto' }, { reason: 'x'.repeat(501) }]) {
      expect(problem(await s.annul(id, {}, body))).toEqual([400, 'validation_failed']);
    }
    expect((await s.annul(id)).statusCode).toBe(200);
    expect(s.logs.length).toBeGreaterThan(0);
    expect(s.logs.join('')).not.toContain(reason);
    expect(JSON.stringify(s.platform.store.activityEntries)).not.toContain(reason);
  });

  it('asks for a session, the origin of the app and an Idempotency-Key', async () => {
    const s = await setup();
    const id = await uploadedId(s);

    for (const response of await Promise.all([
      s.list({ cookie: '' }),
      s.upload({}, { cookie: '' }),
      s.annul(id, { cookie: '' }),
      s.download(id, { cookie: '' }),
    ])) {
      expect(problem(response)).toEqual([401, 'unauthenticated']);
    }
    const origin = 'https://evil.example';
    expect(problem(await s.upload({}, { origin }))).toEqual([403, 'forbidden_origin']);
    expect(problem(await s.annul(id, { origin }))).toEqual([403, 'forbidden_origin']);
    expect(problem(await s.upload({}, { key: null }))).toEqual([400, 'validation_failed']);
  });

  it('limits how many uploads a minute may try', async () => {
    const s = await setup();
    for (let i = 0; i < 10; i++) await s.upload({ year: '1999' });

    expect((await s.upload()).statusCode).toBe(429);
  });
});

describe('who reaches the annual plan', () => {
  it('answers 403 to whoever lacks the capability of each route, before reading the file (CA6)', async () => {
    const s = await setup();
    const id = await uploadedId(s);
    const assistant = await signInWith(s.platform, s, s.entityId, [
      'audits:access',
      'audits:audit:read',
    ]);

    for (const cookie of [s.auditor, assistant]) {
      for (const response of await Promise.all([
        s.list({ cookie }),
        s.upload({}, { cookie }),
        // A type the route does not take: refused by the permission, not by the body.
        s.upload({}, { cookie, contentType: 'image/png' }),
        s.annul(id, { cookie }),
        s.download(id, { cookie }),
      ])) {
        expect(problem(response)).toEqual([403, 'forbidden']);
      }
    }
  });

  it('answers the same 404 to another entity and for an unknown version (CA7)', async () => {
    const s = await setup();
    const id = await uploadedId(s);
    const { entityId } = await plantActiveUser(s.platform, 'B', 'sub-b');
    await plantHeadUser(s.platform, entityId, 'sub-jefe-b');
    const cookie = await s.signIn('sub-jefe-b');

    expect((await s.list({ cookie })).json()).toEqual({ years: [] });
    for (const response of await Promise.all([
      s.annul(id, { cookie }),
      s.download(id, { cookie }),
      s.annul(newId()),
      s.download(newId()),
    ])) {
      expect(response.statusCode).toBe(404);
      expect(response.json()).toMatchObject({ code: 'not_found', detail: 'No such annual plan' });
    }
    expect(statusesIn(await s.list())).toEqual([[2026, '1 effective']]);
  });
});
