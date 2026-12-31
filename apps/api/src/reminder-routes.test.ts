import { auditSchema } from '@app/audits/contracts';
import { newId } from '@app/kernel/id';
import { startSession } from '@app/platform/application';
import {
  createInMemoryPlatform,
  fakeClock,
  plantActiveUser,
  plantHeadUser,
  testCatalogs,
  testIssuer,
} from '@app/platform/application/testing';
import { reminderNoticeListSchema, reminderSchema } from '@app/platform/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { type App, buildApp } from './app.ts';
import { createFakeIdentityProvider } from './identity/testing/fake-identity-provider.ts';
import { inMemoryDeps } from './testing/in-memory-deps.ts';

const publicOrigin = 'https://control-interno.test';
const opened: App[] = [];
const dayMinutes = 24 * 60;

afterEach(async () => {
  await Promise.all(opened.splice(0).map((app) => app.close()));
});

// The fake clock starts on 2026-12-02 at 03:00 in Bogota.
async function setup() {
  const clock = fakeClock();
  const platform = createInMemoryPlatform({ now: clock.now });
  const { deps } = inMemoryDeps(platform, clock.now);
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
  await plantHeadUser(platform, ana.entityId, 'sub-jefe');
  await plantActiveUser(platform, 'B', 'sub-bea');
  const cookie = await signIn('sub-ana');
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
  // The lead's view of it: the head created it without taking part.
  const seen = await app.inject({
    method: 'GET',
    url: `/api/audits/${auditSchema.parse(created.json()).id}`,
    headers: { cookie },
  });
  const audit = auditSchema.parse(seen.json());
  return { app, clock, platform, signIn, cookie, audit };
}

type Setup = Awaited<ReturnType<typeof setup>>;

const reminderUrl = (subjectId: string, subjectType = 'audit') =>
  `/api/reminders/${subjectType}/${subjectId}`;

const send = (
  s: Setup,
  method: 'GET' | 'PUT' | 'DELETE',
  url: string,
  options: { cookie?: string; origin?: string | null; payload?: object | undefined } = {},
) =>
  s.app.inject({
    method,
    url,
    headers: {
      cookie: options.cookie ?? s.cookie,
      ...(options.origin === null ? {} : { origin: options.origin ?? publicOrigin }),
    },
    ...(options.payload === undefined ? {} : { payload: options.payload }),
  });

const schedule = (
  s: Setup,
  payload: object = { dueOn: '2026-12-05', earlyNoticeDays: 2 },
  options: { subjectId?: string; subjectType?: string; cookie?: string } = {},
) =>
  send(s, 'PUT', reminderUrl(options.subjectId ?? s.audit.id, options.subjectType), {
    ...(options.cookie === undefined ? {} : { cookie: options.cookie }),
    payload,
  });

describe('reminder routes', () => {
  it.each([
    ['GET', '/api/reminders'],
    ['GET', reminderUrl(newId())],
    ['PUT', reminderUrl(newId())],
    ['DELETE', reminderUrl(newId())],
  ] as const)('answers 401 to %s %s without a session', async (method, url) => {
    const s = await setup();

    const response = await send(s, method, url, {
      cookie: '',
      payload: method === 'PUT' ? { dueOn: '2026-12-05' } : undefined,
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ code: 'unauthenticated' });
  });

  it('schedules the reminder and returns it again on GET', async () => {
    const s = await setup();

    const scheduled = await schedule(s);
    const read = await send(s, 'GET', reminderUrl(s.audit.id));

    expect(scheduled.statusCode).toBe(200);
    expect(reminderSchema.parse(scheduled.json())).toEqual({
      subjectType: 'audit',
      subjectId: s.audit.id,
      subjectLabel: 'Auditoría al proceso de contratación',
      dueOn: '2026-12-05',
      earlyNoticeDays: 2,
    });
    expect(read.statusCode).toBe(200);
    expect(read.json()).toEqual(scheduled.json());
  });

  it('uses 1 day of early notice when the request leaves it out', async () => {
    const s = await setup();

    const scheduled = await schedule(s, { dueOn: '2026-12-05' });

    expect(scheduled.json()).toMatchObject({ earlyNoticeDays: 1 });
  });

  it('answers the same reminder to a repeated PUT and keeps one', async () => {
    const s = await setup();

    const first = await schedule(s);
    const again = await schedule(s);

    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(first.json());
    expect(s.platform.store.reminders).toHaveLength(1);
  });

  it('reschedules with the new values and keeps the id', async () => {
    const s = await setup();
    await schedule(s);
    const id = s.platform.store.reminders[0]?.id;

    const rescheduled = await schedule(s, { dueOn: '2027-01-20', earlyNoticeDays: 1 });

    expect(rescheduled.json()).toMatchObject({ dueOn: '2027-01-20', earlyNoticeDays: 1 });
    expect(s.platform.store.reminders.map((r) => r.id)).toEqual([id]);
  });

  it.each([
    ['a malformed due date', { dueOn: '05/12/2026' }, {}, 'body.dueOn'],
    ['a day that does not exist', { dueOn: '2027-02-30' }, {}, 'body.dueOn'],
    [
      '3 days of early notice',
      { dueOn: '2026-12-05', earlyNoticeDays: 3 },
      {},
      'body.earlyNoticeDays',
    ],
    [
      'an unknown subject type',
      { dueOn: '2026-12-05' },
      { subjectType: 'finding' },
      'params.subjectType',
    ],
    [
      'a subject id that is not a UUID',
      { dueOn: '2026-12-05' },
      { subjectId: 'no-uuid' },
      'params.subjectId',
    ],
  ])(
    'answers 400 validation_failed to %s and stores nothing',
    async (_c, payload, options, field) => {
      const s = await setup();

      const response = await schedule(s, payload, options);

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ code: 'validation_failed', errors: [{ field }] });
      expect(s.platform.store.reminders).toEqual([]);
    },
  );

  it.each([
    ['today', '2026-12-02'],
    ['yesterday', '2026-12-01'],
  ])('answers 400 due_date_not_in_future to %s and stores nothing', async (_c, dueOn) => {
    const s = await setup();

    const response = await schedule(s, { dueOn });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'due_date_not_in_future' });
    expect(s.platform.store.reminders).toEqual([]);
  });

  it.each([
    ['an audit of another entity', 'sub-bea', true],
    ['an audit that does not exist', 'sub-ana', false],
  ])('answers 404 not_found to %s and stores nothing', async (_c, subject, exists) => {
    const s = await setup();
    const cookie = await s.signIn(subject);

    const response = await schedule(s, undefined, {
      cookie,
      subjectId: exists ? s.audit.id : newId(),
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ status: 404, code: 'not_found' });
    expect(s.platform.store.reminders).toEqual([]);
  });

  it('answers 404 to GET when the actor has no reminder on the subject', async () => {
    const s = await setup();
    await schedule(s);
    const cookie = await s.signIn('sub-bea');

    const response = await send(s, 'GET', reminderUrl(s.audit.id), { cookie });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ code: 'not_found' });
  });

  it.each([
    [0, []],
    [1, ['upcoming']],
    [3, ['due_today']],
    [4, ['overdue']],
  ])('notices the reminder due on 2026-12-05 with 2 days, %i days later', async (days, notices) => {
    const s = await setup();
    await schedule(s);
    s.clock.advanceMinutes(days * dayMinutes);
    const cookie = await s.signIn('sub-ana');

    const response = await send(s, 'GET', '/api/reminders', { cookie });

    expect(response.statusCode).toBe(200);
    const listed = reminderNoticeListSchema.parse(response.json());
    expect(listed.notices.map((n) => n.notice)).toEqual(notices);
    if (notices.length > 0) {
      expect(listed.notices[0]).toMatchObject({ subjectId: s.audit.id, dueOn: '2026-12-05' });
    }
  });

  it('completes the reminder with 204, again with 204, and its notice is gone', async () => {
    const s = await setup();
    await schedule(s, { dueOn: '2026-12-03' });

    const first = await send(s, 'DELETE', reminderUrl(s.audit.id));
    const second = await send(s, 'DELETE', reminderUrl(s.audit.id));
    const listed = await send(s, 'GET', '/api/reminders');

    expect([first.statusCode, second.statusCode]).toEqual([204, 204]);
    expect(listed.json()).toEqual({ notices: [] });
  });

  it.each([
    ['PUT', 'without Origin', null],
    ['DELETE', 'without Origin', null],
    ['PUT', 'from another origin', 'https://evil.example'],
  ] as const)('answers 403 forbidden_origin to %s %s', async (method, _c, origin) => {
    const s = await setup();

    const response = await send(s, method, reminderUrl(s.audit.id), {
      origin,
      payload: method === 'PUT' ? { dueOn: '2026-12-05' } : undefined,
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: 'forbidden_origin' });
    expect(s.platform.store.reminders).toEqual([]);
  });
});
