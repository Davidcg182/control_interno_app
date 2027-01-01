import {
  auditListSchema,
  auditOverviewSchema,
  auditSchema,
  leadCandidatesSchema,
} from '@app/audits/contracts';
import { completePlan } from '@app/audits/application/testing';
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
  const head = await plantHeadUser(platform, ana.entityId, 'sub-jefe');
  return {
    app,
    platform,
    auditStore,
    signIn,
    ana,
    head,
    cookie: await signIn('sub-jefe'),
    anaCookie: await signIn('sub-ana'),
  };
}

type Setup = Awaited<ReturnType<typeof setup>>;

const post = (
  s: Setup,
  options: {
    cookie?: string;
    key?: string | null;
    title?: unknown;
    leadUserId?: unknown;
    origin?: string;
  } = {},
) =>
  s.app.inject({
    method: 'POST',
    url: '/api/audits',
    headers: {
      origin: options.origin ?? publicOrigin,
      ...(options.cookie === undefined ? { cookie: s.cookie } : { cookie: options.cookie }),
      ...(options.key === null ? {} : { 'idempotency-key': options.key ?? newId() }),
    },
    payload: {
      title: options.title ?? 'Auditoría al proceso de contratación',
      ...(options.leadUserId === null ? {} : { leadUserId: options.leadUserId ?? s.ana.userId }),
    },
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
      roleId: role.value.roleId,
    },
  );
  if (!user.ok) throw new Error(user.error);
  return s.signIn('sub-consulta');
}

describe('POST /api/audits', () => {
  it('creates the audit led by the chosen person and records it with the correlation id of the response', async () => {
    const s = await setup();

    const response = await post(s, { title: '  Auditoría al proceso de contratación  ' });

    expect(response.statusCode).toBe(201);
    const audit = auditSchema.parse(response.json());
    expect(audit).toMatchObject({
      title: 'Auditoría al proceso de contratación',
      type: 'internal_control',
      role: null,
      canAssignLead: true,
      steps: [
        { step: 'plan', status: 'available' },
        { step: 'checklist', status: 'locked' },
        { step: 'preliminary_report', status: 'locked' },
        { step: 'auditor_evaluation', status: 'locked' },
        { step: 'final_report', status: 'locked' },
        { step: 'improvement_plan', status: 'locked' },
      ],
    });
    expect(s.platform.store.activityEntries.at(-1)).toMatchObject({
      id: audit.id,
      recordedBy: s.head.userId,
      details: { leadUserId: s.ana.userId },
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

  it('answers 403 to an auditor, who no longer creates audits', async () => {
    const s = await setup();

    const response = await post(s, { cookie: s.anaCookie });

    expect(response.statusCode).toBe(403);
    expect(s.auditStore.audits).toEqual([]);
  });

  it.each([
    ['without a lead', null],
    ['with a lead that is not a UUID', 'ana'],
  ])('answers 400 %s and creates nothing', async (_case, leadUserId) => {
    const s = await setup();

    const response = await post(s, { leadUserId });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      code: 'validation_failed',
      errors: [{ field: 'body.leadUserId' }],
    });
    expect(s.auditStore.audits).toEqual([]);
  });

  it('answers 422 lead_not_assignable to a lead who cannot be one', async () => {
    const s = await setup();

    const response = await post(s, { leadUserId: newId() });

    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ code: 'lead_not_assignable' });
    expect(s.auditStore.audits).toEqual([]);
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

describe('GET /api/audit-overview', () => {
  const url = '/api/audit-overview';

  it('tells the head and the lead what is pending, without the content of the plan', async () => {
    const s = await setup();
    const { id, title } = auditSchema.parse((await post(s)).json());
    s.auditStore.plans.push({
      id: newId(),
      entityId: s.ana.entityId,
      auditId: id,
      version: 1,
      revision: 1,
      content: { ...completePlan, scope: '' },
      updatedBy: s.ana.userId,
      updatedAt: new Date(),
      lastChangeId: newId(),
    });

    const response = await get(s, url);

    expect(response.statusCode).toBe(200);
    const audit = {
      id,
      title,
      role: null,
      leadName: 'sub-ana',
      currentStep: 'plan',
      canAct: true,
      plan: {
        status: 'pending',
        regulationsMissing: true,
        missingBoxes: 1,
        start: { date: completePlan.startDate, alert: 'overdue' },
        pendingSignatures: [],
      },
    };
    expect(response.json()).toEqual({ audits: [audit], truncated: false });
    expect(response.body).not.toContain(completePlan.objective);
    expect(auditOverviewSchema.parse((await get(s, url, s.anaCookie)).json())).toEqual({
      audits: [{ ...audit, role: 'lead_auditor' }],
      truncated: false,
    });
  });

  it('shows nothing of another entity nor of an audit without a part in it (CA14)', async () => {
    const s = await setup();
    await post(s);
    const other = await plantActiveUser(s.platform, 'B', 'sub-otra');
    await plantHeadUser(s.platform, other.entityId, 'sub-otro-jefe');
    const outsider = await signInWithout(s, ['audits:access', 'audits:audit:read']);

    for (const cookie of [await s.signIn('sub-otro-jefe'), outsider]) {
      const response = await get(s, url, cookie);
      expect([response.statusCode, response.json()]).toEqual([
        200,
        { audits: [], truncated: false },
      ]);
    }
  });

  it('answers 401 without a session and 403 without audits:audit:read', async () => {
    const s = await setup();
    const cookie = await signInWithout(s, ['audits:access']);

    expect(problemOf(await get(s, url, ''))).toEqual([401, 'unauthenticated']);
    expect(problemOf(await get(s, url, cookie))).toEqual([403, 'forbidden']);
  });
});

describe('GET /api/audits/:auditId', () => {
  it('returns the audit to its lead', async () => {
    const s = await setup();
    const created = auditSchema.parse((await post(s)).json());

    const response = await get(s, `/api/audits/${created.id}`, s.anaCookie);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      ...created,
      role: 'lead_auditor',
      canAssignLead: false,
    });
  });

  it('shows the progress of the audit in the detail and in the list', async () => {
    const s = await setup();
    const { id } = auditSchema.parse((await post(s)).json());
    const stored = s.auditStore.audits.find((a) => a.id === id);
    if (stored) stored.completedSteps = 1;

    const detail = auditSchema.parse((await get(s, `/api/audits/${id}`)).json());
    const listed = auditListSchema.parse((await get(s, '/api/audits')).json());

    expect(detail.steps.slice(0, 3).map((step) => step.status)).toEqual([
      'completed',
      'available',
      'locked',
    ]);
    expect(listed.audits[0]?.steps).toEqual(detail.steps);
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

const putLead = (
  s: Setup,
  auditId: string,
  userId: unknown,
  options: { cookie?: string; origin?: string } = {},
) =>
  s.app.inject({
    method: 'PUT',
    url: `/api/audits/${auditId}/lead`,
    headers: { origin: options.origin ?? publicOrigin, cookie: options.cookie ?? s.cookie },
    payload: { userId },
  });

const problemOf = (response: LightMyRequestResponse) => [
  response.statusCode,
  response.json<{ code: string }>().code,
];

describe('PUT /api/audits/:auditId/lead', () => {
  const withAudit = async () => {
    const s = await setup();
    return { s, auditId: auditSchema.parse((await post(s)).json()).id };
  };

  it('answers 204 and leaves the new lead in charge', async () => {
    const { s, auditId } = await withAudit();

    const response = await putLead(s, auditId, s.head.userId);

    expect(response.statusCode).toBe(204);
    expect(auditSchema.parse((await get(s, `/api/audits/${auditId}`)).json()).role).toBe(
      'lead_auditor',
    );
  });

  it('answers 401, 403, 400, 404 and 422 without changing the lead', async () => {
    const { s, auditId } = await withAudit();
    const { userId } = s.head;

    expect(problemOf(await putLead(s, auditId, userId, { cookie: '' }))).toEqual([
      401,
      'unauthenticated',
    ]);
    expect(problemOf(await putLead(s, auditId, userId, { cookie: s.anaCookie }))).toEqual([
      403,
      'forbidden',
    ]);
    expect(
      problemOf(await putLead(s, auditId, userId, { origin: 'https://evil.example' })),
    ).toEqual([403, 'forbidden_origin']);
    expect(problemOf(await putLead(s, auditId, 'ana'))).toEqual([400, 'validation_failed']);
    expect(problemOf(await putLead(s, newId(), userId))).toEqual([404, 'not_found']);
    expect(problemOf(await putLead(s, auditId, newId()))).toEqual([422, 'lead_not_assignable']);
    expect(s.auditStore.participants.map((p) => p.userId)).toEqual([s.ana.userId]);
  });
});

describe('GET /api/audit-lead-candidates', () => {
  it('lists who can lead to the head', async () => {
    const s = await setup();

    const response = await get(s, '/api/audit-lead-candidates');

    expect(response.statusCode).toBe(200);
    expect(leadCandidatesSchema.parse(response.json()).candidates).toEqual([
      { userId: s.ana.userId, displayName: 'sub-ana' },
      { userId: s.head.userId, displayName: 'sub-jefe' },
    ]);
  });

  it('answers 403 to an auditor and 401 without a session', async () => {
    const s = await setup();
    const url = '/api/audit-lead-candidates';

    expect(problemOf(await get(s, url, s.anaCookie))).toEqual([403, 'forbidden']);
    expect(problemOf(await get(s, url, ''))).toEqual([401, 'unauthenticated']);
  });
});
