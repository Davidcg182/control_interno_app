import { Writable } from 'node:stream';
import { completeStep } from '@app/audits/application';
import { type PlanSuggestionsDto, planSuggestionsSchema } from '@app/audits/contracts';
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

const law87 = 'LEY-87-1993';
const objective = 'Verificar la gestión del talento humano';

// An audit led by Ana on one norm, with the objective and the scope saved.
async function setup({ scope = 'Vigencia 2026' } = {}) {
  const clock = fakeClock();
  const platform = createInMemoryPlatform({ now: clock.now });
  const { deps, auditStore, audits, advisor, plantBackupAdvisor } = inMemoryDeps(
    platform,
    clock.now,
  );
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
  const cookie = await signIn('sub-ana');
  const send = (
    method: 'GET' | 'POST' | 'PUT' | 'PATCH',
    url: string,
    options: { cookie?: string; payload?: object; headers?: object } = {},
  ) =>
    app.inject({
      method,
      url,
      headers: {
        origin: publicOrigin,
        cookie: options.cookie ?? cookie,
        ...options.headers,
      },
      ...(options.payload ? { payload: options.payload } : {}),
    });
  const created = await send('POST', '/api/audits', {
    cookie: headCookie,
    headers: { 'idempotency-key': newId() },
    payload: { title: 'Contratación', leadUserId: ana.userId },
  });
  const auditId = created.json<{ id: string }>().id;
  await send('PATCH', `/api/audits/${auditId}/regulations`, {
    cookie: headCookie,
    payload: { add: [law87], remove: [] },
  });
  const planUrl = `/api/audits/${auditId}/plan`;
  const url = `${planUrl}/suggestions`;
  const planOf = async () =>
    (await send('GET', planUrl)).json<{ revision: number; content: object }>();
  const save = async (changes: object, extra: object = {}) => {
    const { revision, content } = await planOf();
    return send('PUT', planUrl, {
      payload: { revision, content: { ...content, ...changes }, ...extra },
    });
  };
  await save({ objective, scope });
  const ask = (options: { cookie?: string; key?: string; headers?: object; url?: string } = {}) =>
    send('POST', options.url ?? url, {
      ...(options.cookie === undefined ? {} : { cookie: options.cookie }),
      headers: { 'idempotency-key': options.key ?? newId(), ...options.headers },
    });
  return {
    app,
    platform,
    ana,
    auditId,
    audits,
    auditStore,
    advisor,
    plantBackupAdvisor,
    logs,
    signIn,
    headCookie,
    url,
    send,
    save,
    planOf,
    ask,
    asked: async () => (await ask()).json<PlanSuggestionsDto>(),
  };
}

const problem = (response: LightMyRequestResponse) => [
  response.statusCode,
  response.json<{ code: string }>().code,
];

describe('POST /api/audits/:auditId/plan/suggestions', () => {
  it('answers what the three fields may say, and records the request (CA1, CA9)', async () => {
    const { ask, platform } = await setup();

    const response = await ask();

    expect(response.statusCode).toBe(200);
    const body = planSuggestionsSchema.strict().parse(response.json());
    expect(body.suggestions.map((s) => s.field)).toEqual([
      'resources',
      'risksAndOpportunities',
      'criteria',
    ]);
    expect(body.suggestions[2]).toMatchObject({
      regulationCode: law87,
      citation: {
        label: 'Ley 87 de 1993, art. 12, lit. e)',
        leadIn: 'Serán funciones del auditor interno las siguientes:',
      },
    });
    expect(body).toMatchObject({ discarded: 1, uncoveredCodes: [] });
    const entry = platform.store.activityEntries.at(-1);
    expect(entry).toMatchObject({
      action: 'audits:plan_proposal:created',
      origin: 'ai',
      correlationId: expect.any(String) as string,
    });
  });

  it('asks the model once however many times the same request is sent', async () => {
    const { ask, advisor } = await setup();
    const key = newId();

    const [first, second] = [await ask({ key }), await ask({ key })];

    expect(second.json()).toEqual(first.json());
    expect(advisor.requests).toHaveLength(1);
  });

  it('answers 409 with what the plan lacks (CA2)', async () => {
    const { ask, advisor } = await setup({ scope: '' });

    const refused = await ask();

    expect(problem(refused)).toEqual([409, 'suggestions_need_plan_data']);
    expect(refused.json()).toMatchObject({ missing: ['scope'] });
    expect(advisor.requests).toEqual([]);
  });

  it.each([
    ['quota_exhausted', 'service_limit_reached'],
    ['unavailable', 'assistant_busy'],
    ['invalid_output', 'assistant_busy'],
  ] as const)('answers 503 to %s as %s, without the cause (CA11)', async (failure, code) => {
    const { ask, advisor, send, url } = await setup();
    advisor.failure = failure;

    const refused = await ask();

    expect(problem(refused)).toEqual([503, code]);
    expect(refused.body).not.toContain(failure);
    expect((await send('GET', url)).json()).toMatchObject({ suggestions: [] });
  });

  it('offers the backup when the main model ran out, and uses it with the same key', async () => {
    const { advisor, plantBackupAdvisor, url, send, platform } = await setup();
    advisor.failure = 'quota_exhausted';
    const backup = plantBackupAdvisor();
    const headers = { 'idempotency-key': newId() };

    expect(problem(await send('POST', url, { headers }))).toEqual([
      503,
      'assistant_backup_available',
    ]);
    const answered = await send('POST', url, { headers, payload: { useBackup: true } });

    expect(answered.statusCode).toBe(200);
    expect([advisor.requests.length, backup.requests.length]).toEqual([1, 1]);
    expect(platform.store.activityEntries.at(-1)?.action).toBe('audits:plan_proposal:created');
  });

  it('answers 429 to the sixth proposal of the day', async () => {
    const { ask, auditStore, auditId } = await setup();
    await ask();
    const [kept] = auditStore.proposals;
    if (!kept) throw new Error('Nothing kept');
    for (let i = 0; i < 4; i++) auditStore.proposals.push({ ...kept, auditId, id: newId() });

    expect(problem(await ask())).toEqual([429, 'suggestions_daily_limit']);
  });

  it('takes five requests a minute', async () => {
    const { ask, advisor } = await setup();
    advisor.failure = 'unavailable';
    for (let i = 0; i < 5; i++) expect((await ask()).statusCode).toBe(503);

    expect((await ask()).statusCode).toBe(429);
    expect(advisor.requests).toHaveLength(5);
  });

  it('refuses no key, no session, a foreign origin and a wrong id', async () => {
    const { ask, send, url, advisor } = await setup();

    expect((await send('POST', url)).statusCode).toBe(400);
    expect((await ask({ url: '/api/audits/x/plan/suggestions' })).statusCode).toBe(400);
    expect((await ask({ cookie: '' })).statusCode).toBe(401);
    expect((await ask({ headers: { origin: 'https://evil.test' } })).statusCode).toBe(403);
    expect(advisor.requests).toEqual([]);
  });

  it('writes neither the plan nor what was suggested in the logs', async () => {
    const { ask, logs } = await setup();
    await ask();

    expect(logs.join('')).not.toMatch(/talento humano|Vigencia 2026|Pérdida de información/);
  });
});

describe('deciding on a suggestion (CA7)', () => {
  it('takes away the rejected one and the one saved in the plan', async () => {
    const { asked, send, save, url, auditStore } = await setup();
    const [resources, risks, criterion] = (await asked()).suggestions;
    if (!resources || !risks || !criterion) throw new Error('Missing');

    const rejected = await send('POST', `${url}/${risks.id}/rejection`);
    const saved = await save(
      { resources: resources.text },
      { acceptedSuggestionIds: [resources.id] },
    );

    expect([rejected.statusCode, rejected.body, saved.statusCode]).toEqual([204, '', 200]);
    expect((await send('GET', url)).json<PlanSuggestionsDto>().suggestions).toEqual([criterion]);
    expect(auditStore.decisions.map((d) => d.decision)).toEqual(['rejected', 'applied']);
    expect((await send('POST', `${url}/${risks.id}/rejection`)).statusCode).toBe(204);
    expect(problem(await send('POST', `${url}/${resources.id}/rejection`))).toEqual([
      409,
      'suggestion_decided',
    ]);
  });

  it('refuses an unknown suggestion, a wrong id and a foreign origin', async () => {
    const { send, url, save } = await setup();
    const headers = { origin: 'https://evil.test' };

    expect(problem(await send('POST', `${url}/${newId()}/rejection`))).toEqual([404, 'not_found']);
    expect((await send('POST', `${url}/x/rejection`)).statusCode).toBe(400);
    expect((await send('POST', `${url}/${newId()}/rejection`, { headers })).statusCode).toBe(403);
    expect((await save({}, { acceptedSuggestionIds: ['x'] })).statusCode).toBe(400);
  });
});

describe('who may use them (CA10)', () => {
  const everything = async (
    { send, url }: Pick<Awaited<ReturnType<typeof setup>>, 'send' | 'url'>,
    cookie: string,
  ) =>
    Promise.all([
      send('GET', url, { cookie }),
      send('POST', url, { cookie, headers: { 'idempotency-key': newId() } }),
      send('POST', `${url}/${newId()}/rejection`, { cookie }),
    ]);

  it('answers 403 to who reads the plan and does not write it', async () => {
    const s = await setup();
    const { entityId } = s.ana;
    for (const [role, capabilities] of [
      ['auditor', ['audits:access', 'audits:audit:read', 'audits:audit:update']],
      ['assistant', ['audits:access', 'audits:audit:read']],
    ] as const) {
      const created = await createRole(
        { roles: s.platform.roles, catalogs: testCatalogs },
        { entityId, name: `Rol ${role}`, capabilities: [...capabilities] },
      );
      if (!created.ok) throw new Error(created.error);
      const user = await registerUser(s.platform, {
        entityId,
        displayName: role,
        issuer: testIssuer,
        subject: `sub-${role}`,
        roleId: created.value.roleId,
      });
      if (!user.ok) throw new Error(user.error);
      await s.audits.addParticipant({
        entityId,
        auditId: s.auditId,
        userId: user.value.userId,
        role,
      });

      for (const response of await everything(s, await s.signIn(`sub-${role}`))) {
        expect(problem(response)).toEqual([403, 'forbidden']);
      }
    }
    expect(s.advisor.requests).toEqual([]);
  });

  it('answers 404 to another entity and to an unknown audit, and 409 once approved', async () => {
    const s = await setup();
    await plantActiveUser(s.platform, 'B', 'sub-otra');
    const other = await s.signIn('sub-otra');

    for (const response of await everything(s, other)) {
      expect(problem(response)).toEqual([404, 'not_found']);
    }
    const unknown = { ...s, url: `/api/audits/${newId()}/plan/suggestions` };
    for (const response of await everything(unknown, s.headCookie)) {
      expect(problem(response)).toEqual([404, 'not_found']);
    }
    await s.audits.updateProgress(s.ana.entityId, s.auditId, (n) => completeStep(n, 'plan'));
    for (const response of await everything(s, s.headCookie)) {
      expect(problem(response)).toEqual([409, 'plan_approved']);
    }
  });
});
