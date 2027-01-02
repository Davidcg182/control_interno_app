import { Writable } from 'node:stream';
import { newId } from '@app/kernel/id';
import { startSession } from '@app/platform/application';
import { createTeamFixture, days, testIssuer } from '@app/platform/application/testing';
import { actorSchema, teamSchema } from '@app/platform/contracts';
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
  const team = createTeamFixture();
  const identity = createFakeIdentityProvider();
  const logs: string[] = [];
  const app = buildApp({
    config: { publicOrigin, cookieSecret: 's'.repeat(32), logLevel: 'info', trustProxy: false },
    identityProvider: identity.provider,
    ...inMemoryDeps(team.platform, team.clock.now, team.mailer.mailer, team.identity.accounts).deps,
    logStream: new Writable({
      write(chunk: Buffer, _encoding, done) {
        logs.push(chunk.toString());
        done();
      },
    }),
  });
  opened.push(app);
  const entityId = await team.plantTeamEntity('Itagüí');
  const head = await team.plantMember(entityId, 'Jefe de Control', 'jefe');
  const ana = await team.plantMember(entityId, 'Auditor', 'ana');
  const signIn = async (subject: string) => {
    const started = await startSession(team.deps, { issuer: testIssuer, subject });
    if (!started.ok) throw new Error(started.error);
    return `__Host-session=${started.value.token}`;
  };
  const headCookie = await signIn('jefe');
  const anaCookie = await signIn('ana');

  const send = (
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    url: string,
    options: { cookie?: string; payload?: object; headers?: Record<string, string> } = {},
  ) =>
    app.inject({
      method,
      url,
      headers: {
        origin: publicOrigin,
        cookie: options.cookie ?? headCookie,
        ...options.headers,
      },
      ...(options.payload === undefined ? {} : { payload: options.payload }),
    });

  const invite = (
    body: Partial<{ name: string; email: string; roleId: string }> = {},
    options: { cookie?: string; key?: string } = {},
  ) =>
    send('POST', '/api/team/invitations', {
      ...(options.cookie === undefined ? {} : { cookie: options.cookie }),
      headers: { 'idempotency-key': options.key ?? newId() },
      payload: {
        name: 'Luis Pérez',
        email: 'luis@itagui.gov.co',
        roleId: team.roleIdOf(entityId, 'Auditor'),
        ...body,
      },
    });

  return { app, team, identity, logs, entityId, head, ana, anaCookie, send, invite, signIn };
}

type Setup = Awaited<ReturnType<typeof setup>>;

const userIdOf = (response: LightMyRequestResponse) => response.json<{ userId: string }>().userId;

const problem = (response: LightMyRequestResponse) => [
  response.statusCode,
  response.json<{ code: string }>().code,
];

// An invited person signs in at the provider and comes back to the API.
async function firstLogin(s: Setup, account: { subject: string; emailVerified?: boolean }) {
  const start = await s.app.inject({ method: 'GET', url: '/api/auth/login?returnTo=%2Fhome' });
  const state = new URL(String(start.headers.location)).searchParams.get('state') ?? '';
  const loginCookie = [start.headers['set-cookie'] ?? []].flat()[0]?.split(';')[0] ?? '';
  const code = s.identity.issueCode({ issuer: testIssuer, emailVerified: true, ...account });
  const done = await s.app.inject({
    method: 'GET',
    url: `/api/auth/callback?code=${code}&state=${state}`,
    headers: { cookie: loginCookie },
  });
  const session = [done.headers['set-cookie'] ?? []]
    .flat()
    .find((cookie) => cookie.startsWith('__Host-session='))
    ?.split(';')[0];
  return { done, session };
}

describe('GET /api/team', () => {
  it('lists the team and roles for who may read users', async () => {
    const s = await setup();
    await s.invite();

    const response = await s.send('GET', '/api/team');

    expect(response.statusCode).toBe(200);
    const body = teamSchema.parse(response.json());
    expect(body.members.map((m) => [m.displayName, m.status])).toEqual([
      ['jefe', 'active'],
      ['ana', 'active'],
      ['Luis Pérez', 'invited'],
    ]);
    expect(body.roles.map((r) => r.name)).toEqual(['Jefe de Control', 'Auditor', 'Auxiliar']);
    expect(body.members.map((m) => m.emailStatus)).toEqual([null, null, 'sent']);
  });

  it('answers 401 without a session and 403 without the capability', async () => {
    const s = await setup();

    expect(problem(await s.send('GET', '/api/team', { cookie: '' }))).toEqual([
      401,
      'unauthenticated',
    ]);
    expect(problem(await s.send('GET', '/api/team', { cookie: s.anaCookie }))).toEqual([
      403,
      'forbidden',
    ]);
  });
});

describe('POST /api/team/invitations', () => {
  it('invites once per idempotency key', async () => {
    const s = await setup();
    const key = newId();

    const created = await s.invite({}, { key });
    const retried = await s.invite({}, { key });

    expect(created.statusCode).toBe(201);
    expect(created.json()).toEqual({ userId: userIdOf(created), emailStatus: 'sent' });
    expect(retried.json()).toEqual(created.json());
    expect(s.team.mailer.sent).toHaveLength(1);
    expect(s.team.platform.store.users).toHaveLength(3);
    expect(problem(await s.invite({ name: 'Otro' }, { key }))).toEqual([
      422,
      'idempotency_key_reused',
    ]);
  });

  it.each([
    ['a bad email', { email: 'luis' }],
    ['an empty name', { name: '  ' }],
    ['a role that is not a uuid', { roleId: 'auditor' }],
  ])('answers 400 to %s', async (_case, body) => {
    const s = await setup();

    expect(problem(await s.invite(body))).toEqual([400, 'validation_failed']);
  });

  it('requires the Idempotency-Key and the own origin', async () => {
    const s = await setup();
    const payload = {
      name: 'Luis',
      email: 'luis@itagui.gov.co',
      roleId: s.team.roleIdOf(s.entityId, 'Auditor'),
    };

    const withoutKey = await s.send('POST', '/api/team/invitations', { payload });
    const foreign = await s.send('POST', '/api/team/invitations', {
      payload,
      headers: { 'idempotency-key': newId(), origin: 'https://evil.example' },
    });

    expect(problem(withoutKey)).toEqual([400, 'validation_failed']);
    expect(problem(foreign)).toEqual([403, 'forbidden_origin']);
  });

  it('answers 403 to who may not invite, or to a role above the actor', async () => {
    const s = await setup();
    await s.team.plantCustomMember(s.entityId, 'clerk', ['audits:access', 'platform:user:invite']);
    const clerk = await s.signIn('clerk');

    expect(problem(await s.invite({}, { cookie: s.anaCookie }))).toEqual([403, 'forbidden']);
    expect(
      problem(
        await s.invite({ roleId: s.team.roleIdOf(s.entityId, 'Auditor') }, { cookie: clerk }),
      ),
    ).toEqual([403, 'cannot_grant_role']);
  });

  it('answers 409 with the date to a registered email, without naming the other entity', async () => {
    const s = await setup();
    const other = await s.team.plantTeamEntity('Envigado');
    await s.team.plantMember(other, 'Auditor', 'luis');

    const response = await s.invite();

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      code: 'email_already_registered',
      registeredSince: s.team.clock.now().toISOString(),
    });
    expect(response.body).not.toContain('Envigado');
    expect(response.body).not.toContain(other);
  });

  it('answers 409 to a third head of control and 404 to a role of another entity', async () => {
    const s = await setup();
    const other = await s.team.plantTeamEntity('Envigado');
    const headRole = s.team.roleIdOf(s.entityId, 'Jefe de Control');
    await s.invite({ roleId: headRole, email: 'b@itagui.gov.co' });

    expect(problem(await s.invite({ roleId: headRole }))).toEqual([409, 'admin_limit_reached']);
    expect(problem(await s.invite({ roleId: s.team.roleIdOf(other, 'Auditor') }))).toEqual([
      404,
      'not_found',
    ]);
  });

  it('allows ten invitations a minute', async () => {
    const s = await setup();
    for (let i = 0; i < 10; i++) {
      expect((await s.invite({ email: `p${String(i)}@itagui.gov.co` })).statusCode).toBe(201);
    }

    expect(problem(await s.invite({ email: 'once@itagui.gov.co' }))).toEqual([429, 'rate_limited']);
  });
});

describe('POST /api/team/invitations/:userId/resend', () => {
  const resend = (s: Setup, userId: string, options: { key?: string; cookie?: string } = {}) =>
    s.send('POST', `/api/team/invitations/${userId}/resend`, {
      ...(options.cookie === undefined ? {} : { cookie: options.cookie }),
      headers: { 'idempotency-key': options.key ?? newId() },
    });

  it('keeps an invitation whose email failed, shows it and resends it once per key', async () => {
    const s = await setup();
    s.team.mailer.control.failing = 'mail_unavailable';
    const created = await s.invite();
    const userId = userIdOf(created);
    s.team.mailer.control.failing = null;
    const key = newId();

    const failedTeam = teamSchema.parse((await s.send('GET', '/api/team')).json());
    const resent = await resend(s, userId, { key });
    const retried = await resend(s, userId, { key });

    expect(created.json()).toEqual({ userId, emailStatus: 'failed' });
    expect(failedTeam.members.find((m) => m.userId === userId)?.emailStatus).toBe('failed');
    expect(resent.statusCode).toBe(201);
    expect(resent.json()).toEqual({ userId, emailStatus: 'sent' });
    expect(retried.json()).toEqual(resent.json());
    expect(s.team.mailer.sent).toHaveLength(1);
  });

  it('answers 429 before 60 seconds of an email that went out', async () => {
    const s = await setup();
    const userId = userIdOf(await s.invite());

    expect(problem(await resend(s, userId))).toEqual([429, 'resend_too_soon']);
    s.team.clock.advanceMinutes(1);
    expect((await resend(s, userId)).statusCode).toBe(201);
  });

  it('answers 403 without the capability, 404 to a member or an unknown id', async () => {
    const s = await setup();
    const userId = userIdOf(await s.invite());
    s.team.clock.advanceMinutes(1);

    expect(problem(await resend(s, userId, { cookie: s.anaCookie }))).toEqual([403, 'forbidden']);
    expect(problem(await resend(s, s.ana.userId))).toEqual([404, 'not_found']);
    expect(problem(await resend(s, newId()))).toEqual([404, 'not_found']);
  });

  it('requires the Idempotency-Key and the own origin', async () => {
    const s = await setup();
    const userId = userIdOf(await s.invite());
    const url = `/api/team/invitations/${userId}/resend`;

    expect(problem(await s.send('POST', url))).toEqual([400, 'validation_failed']);
    expect(
      problem(
        await s.app.inject({
          method: 'POST',
          url,
          headers: { cookie: await s.signIn('jefe'), 'idempotency-key': newId() },
        }),
      ),
    ).toEqual([403, 'forbidden_origin']);
  });

  it('keeps addresses and email texts out of the logs', async () => {
    const s = await setup();
    const userId = userIdOf(await s.invite());
    s.team.clock.advanceMinutes(1);
    await resend(s, userId);

    const logs = s.logs.join('');
    expect(logs).not.toContain('luis@itagui.gov.co');
    expect(logs).not.toContain('Invitación');
  });
});

describe('managing members', () => {
  it('revokes an invitation, and answers 404 for anything that is not one', async () => {
    const s = await setup();
    const userId = userIdOf(await s.invite());

    const revoked = await s.send('DELETE', `/api/team/invitations/${userId}`);
    const again = await s.send('DELETE', `/api/team/invitations/${userId}`);
    const account = await s.send('DELETE', `/api/team/invitations/${s.ana.userId}`);

    expect(revoked.statusCode).toBe(204);
    expect(s.team.identity.store).toEqual([]);
    expect(problem(again)).toEqual([404, 'not_found']);
    expect(problem(account)).toEqual([404, 'not_found']);
  });

  it('revokes although the provider is down, and leaves a warning without the address', async () => {
    const s = await setup();
    const userId = userIdOf(await s.invite());
    s.team.identity.breakDown();

    expect((await s.send('DELETE', `/api/team/invitations/${userId}`)).statusCode).toBe(204);

    const warnings = s.logs
      .map((line) => JSON.parse(line) as { level: number; msg: string; userId?: string })
      .filter((entry) => entry.level === 40);
    expect(warnings).toMatchObject([{ msg: 'Account left open at the identity provider', userId }]);
    expect(s.logs.join('')).not.toContain('luis@itagui.gov.co');
  });

  it('changes a role, which applies to the next request of that user', async () => {
    const s = await setup();

    const response = await s.send('PUT', `/api/team/members/${s.ana.userId}/role`, {
      payload: { roleId: s.team.roleIdOf(s.entityId, 'Auxiliar') },
    });

    expect(response.statusCode).toBe(204);
    const me = await s.send('GET', '/api/me', { cookie: s.anaCookie });
    expect(actorSchema.parse(me.json()).capabilities).toEqual([
      'audits:access',
      'audits:audit:read',
      'audits:checklist:update',
    ]);
  });

  it('disables a user, who loses access on the next request', async () => {
    const s = await setup();

    const response = await s.send('PUT', `/api/team/members/${s.ana.userId}/status`, {
      payload: { status: 'disabled' },
    });

    expect([response.statusCode, response.json()]).toEqual([200, { account: 'synced' }]);
    expect((await s.send('GET', '/api/me', { cookie: s.anaCookie })).statusCode).toBe(401);
  });

  it('ends the access although the provider is down, says so and completes it when repeated', async () => {
    const s = await setup();
    const account = s.team.identity.plant({ subject: 'ana', email: 'ana@itagui.gov.co' });
    const disable = () =>
      s.send('PUT', `/api/team/members/${s.ana.userId}/status`, {
        payload: { status: 'disabled' },
      });
    s.team.identity.breakDown();

    const failed = await disable();
    expect([failed.statusCode, failed.json()]).toEqual([200, { account: 'failed' }]);
    expect((await s.send('GET', '/api/me', { cookie: s.anaCookie })).statusCode).toBe(401);

    s.team.identity.control.failing = [];
    expect((await disable()).json()).toEqual({ account: 'synced' });
    expect(account.enabled).toBe(false);
  });

  it('keeps one head of control', async () => {
    const s = await setup();

    const demoted = await s.send('PUT', `/api/team/members/${s.head.userId}/role`, {
      payload: { roleId: s.team.roleIdOf(s.entityId, 'Auditor') },
    });
    const disabled = await s.send('PUT', `/api/team/members/${s.head.userId}/status`, {
      payload: { status: 'disabled' },
    });

    expect(problem(demoted)).toEqual([409, 'last_admin_required']);
    expect(problem(disabled)).toEqual([409, 'last_admin_required']);
  });

  it.each([
    ['DELETE', 'invitations/:id', undefined],
    ['PUT', 'members/:id/role', 'role'],
    ['PUT', 'members/:id/status', 'status'],
  ] as const)(
    '%s %s answers 404 across entities and 403 without the capability',
    async (method, path, body) => {
      const s = await setup();
      const other = await s.team.plantTeamEntity('Envigado');
      const stranger = await s.team.plantMember(other, 'Auditor', 'otro');
      const payload =
        body === 'role'
          ? { roleId: s.team.roleIdOf(s.entityId, 'Auxiliar') }
          : body === 'status'
            ? { status: 'disabled' }
            : undefined;
      const url = `/api/team/${path.replace(':id', stranger.userId)}`;
      const request = payload === undefined ? {} : { payload };

      expect(problem(await s.send(method, url, request))).toEqual([404, 'not_found']);
      expect(problem(await s.send(method, url, { ...request, cookie: s.anaCookie }))).toEqual([
        403,
        'forbidden',
      ]);
    },
  );
});

describe('GET /api/auth/callback with an invitation', () => {
  it('accepts it, opens the session and shows the invited name', async () => {
    const s = await setup();
    const subject = s.team.subjectOf(userIdOf(await s.invite())) ?? '';

    const { done, session } = await firstLogin(s, { subject });

    expect(done.headers.location).toBe(`${publicOrigin}/home`);
    const me = await s.send('GET', '/api/me', { cookie: session ?? '' });
    expect(actorSchema.parse(me.json()).displayName).toBe('Luis Pérez');
    expect(s.team.actions()).toContain('platform:user:joined');
    expect(s.logs.join('')).not.toMatch(/itagui\.gov\.co/i);
  });

  it.each([
    ['the email is not verified', { emailVerified: false }, 'email_not_verified', 0],
    ['the account is not the invited one', { subject: 'sub-otra' }, 'not_registered', 0],
    ['the invitation expired', {}, 'not_registered', 7],
  ])('lets nobody in when %s', async (_case, account, loginError, age) => {
    const s = await setup();
    const userId = userIdOf(await s.invite());
    s.team.clock.advanceMinutes(days(age));

    const { done, session } = await firstLogin(s, {
      subject: s.team.subjectOf(userId) ?? '',
      ...account,
    });

    expect(done.headers.location).toBe(`${publicOrigin}/?login_error=${loginError}`);
    expect(session).toBeUndefined();
    expect(s.team.userOf(userId)?.status).toBe('invited');
  });
});
