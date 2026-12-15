import { Writable } from 'node:stream';
import {
  createInMemoryPlatform,
  fakeClock,
  hashOf,
  plantActiveUser,
  testIssuer,
} from '@app/platform/application/testing';
import { actorSchema } from '@app/platform/contracts';
import type { LightMyRequestResponse } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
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
  const identity = createFakeIdentityProvider();
  const logs: string[] = [];
  const app = buildApp({
    config: { publicOrigin, cookieSecret: 's'.repeat(32), logLevel: 'info', trustProxy: false },
    identityProvider: identity.provider,
    ...inMemoryDeps(platform, clock.now).deps,
    logStream: new Writable({
      write(chunk: Buffer, _encoding, done) {
        logs.push(chunk.toString());
        done();
      },
    }),
  });
  opened.push(app);
  const ana = await plantActiveUser(platform, 'A', 'sub-ana');
  return { app, platform, clock, identity, logs, ana };
}

type Setup = Awaited<ReturnType<typeof setup>>;

const setCookies = (response: LightMyRequestResponse): string[] => {
  const header = response.headers['set-cookie'];
  return header === undefined ? [] : [header].flat();
};

const setCookie = (response: LightMyRequestResponse, name: string): string | undefined =>
  setCookies(response).find((cookie) => cookie.startsWith(`${name}=`));

const cookiePair = (response: LightMyRequestResponse, name: string): string => {
  const cookie = setCookie(response, name);
  if (!cookie) throw new Error(`Response did not set ${name}`);
  return cookie.split(';')[0] ?? '';
};

const isCleared = (cookie: string | undefined) =>
  cookie !== undefined && /Max-Age=0|Expires=Thu, 01 Jan 1970/.test(cookie);

const location = (response: LightMyRequestResponse) => new URL(String(response.headers.location));

async function beginLogin({ app }: Setup, returnTo?: string) {
  const query = returnTo === undefined ? '' : `?returnTo=${encodeURIComponent(returnTo)}`;
  const response = await app.inject({ method: 'GET', url: `/api/auth/login${query}` });
  const redirectedTo = response.headers.location;
  const state = redirectedTo ? new URL(redirectedTo).searchParams.get('state') : null;
  return { response, state: state ?? '' };
}

async function callback(s: Setup, query: string, cookie?: string) {
  return s.app.inject({
    method: 'GET',
    url: `/api/auth/callback?${query}`,
    headers: cookie === undefined ? {} : { cookie },
  });
}

async function login(s: Setup, subject = 'sub-ana', returnTo?: string) {
  const { response, state } = await beginLogin(s, returnTo);
  const code = s.identity.issueCode({ issuer: testIssuer, subject });
  const done = await callback(
    s,
    `code=${code}&state=${state}`,
    cookiePair(response, '__Host-login'),
  );
  return { done, session: setCookie(done, '__Host-session') };
}

async function loggedIn(s: Setup) {
  const { done } = await login(s);
  return cookiePair(done, '__Host-session');
}

const me = (s: Setup, cookie?: string) =>
  s.app.inject({ method: 'GET', url: '/api/me', headers: cookie === undefined ? {} : { cookie } });

const logout = (s: Setup, headers: Record<string, string>) =>
  s.app.inject({ method: 'POST', url: '/api/auth/logout', headers });

describe('GET /api/auth/login', () => {
  it('redirects to the provider with PKCE, state and nonce, and keeps the transaction in a cookie', async () => {
    const s = await setup();

    const { response } = await beginLogin(s, '/audits?page=2');

    expect(response.statusCode).toBe(302);
    const target = location(response);
    expect(target.origin).toBe('https://idp.test');
    expect(target.searchParams.get('response_type')).toBe('code');
    expect(target.searchParams.get('code_challenge_method')).toBe('S256');
    for (const param of ['code_challenge', 'state', 'nonce']) {
      expect(target.searchParams.get(param)).toMatch(/.{16,}/);
    }
    const cookie = setCookie(response, '__Host-login') ?? '';
    expect(cookie).toMatch(/; Max-Age=600/);
    expect(cookie).toMatch(/; Path=\/(;|$)/);
    expect(cookie).toMatch(/; HttpOnly/);
    expect(cookie).toMatch(/; Secure/);
    expect(cookie).toMatch(/; SameSite=Lax/);
    expect(cookie).not.toMatch(/Domain=/);
  });

  it.each([
    ['a protocol-relative URL', '//evil.example/steal'],
    ['a backslash trick', '/\\evil.example'],
    ['an absolute URL', 'https://evil.example/'],
    ['a relative path without slash', 'audits'],
  ])('ignores %s as returnTo (no open redirect)', async (_case, returnTo) => {
    const s = await setup();

    const { done } = await login(s, 'sub-ana', returnTo);

    expect(done.headers.location).toBe(`${publicOrigin}/`);
  });

  it('answers 503 and sets no cookie when the provider is unreachable (fails closed)', async () => {
    const s = await setup();
    s.identity.control.unavailable = true;

    const { response } = await beginLogin(s);

    expect(response.statusCode).toBe(503);
    expect(response.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(response.json()).toMatchObject({ status: 503, code: 'identity_provider_unavailable' });
    expect(setCookie(response, '__Host-login')).toBeUndefined();
  });
});

describe('GET /api/auth/callback', () => {
  it('opens a session with a strict host-only cookie, drops the transaction and returns to returnTo', async () => {
    const s = await setup();

    const { done, session } = await login(s, 'sub-ana', '/audits?page=2');

    expect(done.statusCode).toBe(302);
    expect(done.headers.location).toBe(`${publicOrigin}/audits?page=2`);
    expect(session).toMatch(/^__Host-session=[A-Za-z0-9_-]{43};/);
    expect(session).toMatch(/; Path=\/(;|$)/);
    expect(session).toMatch(/; HttpOnly/);
    expect(session).toMatch(/; Secure/);
    expect(session).toMatch(/; SameSite=Strict/);
    expect(isCleared(setCookie(done, '__Host-login'))).toBe(true);
    const token = cookiePair(done, '__Host-session').split('=')[1] ?? '';
    expect(s.platform.store.sessions.map((stored) => stored.tokenHash)).toEqual([hashOf(token)]);
  });

  const failures: [string, (s: Setup) => Promise<LightMyRequestResponse>][] = [
    [
      'a different state',
      async (s) => {
        const { response } = await beginLogin(s);
        const code = s.identity.issueCode({ issuer: testIssuer, subject: 'sub-ana' });
        return callback(s, `code=${code}&state=forged`, cookiePair(response, '__Host-login'));
      },
    ],
    [
      'no transaction cookie',
      async (s) => {
        const { state } = await beginLogin(s);
        const code = s.identity.issueCode({ issuer: testIssuer, subject: 'sub-ana' });
        return callback(s, `code=${code}&state=${state}`);
      },
    ],
    [
      'a tampered transaction cookie',
      async (s) => {
        const { response, state } = await beginLogin(s);
        const code = s.identity.issueCode({ issuer: testIssuer, subject: 'sub-ana' });
        const [name, value = ''] = cookiePair(response, '__Host-login').split('=');
        const tampered = `${String(name)}=${value.startsWith('A') ? 'B' : 'A'}${value.slice(1)}`;
        return callback(s, `code=${code}&state=${state}`, tampered);
      },
    ],
    [
      'an error from the provider',
      async (s) => {
        const { response, state } = await beginLogin(s);
        return callback(
          s,
          `error=access_denied&state=${state}`,
          cookiePair(response, '__Host-login'),
        );
      },
    ],
  ];

  it.each(failures)('rejects %s without opening a session', async (_case, attempt) => {
    const s = await setup();

    const response = await attempt(s);

    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe(`${publicOrigin}/?login_error=failed`);
    expect(setCookie(response, '__Host-session')).toBeUndefined();
    expect(s.platform.store.sessions).toEqual([]);
  });

  it('rejects an identity without account or verified email', async () => {
    const s = await setup();

    const { done, session } = await login(s, 'sub-unknown');

    expect(done.headers.location).toBe(`${publicOrigin}/?login_error=email_not_verified`);
    expect(session).toBeUndefined();
    expect(s.platform.store.sessions).toEqual([]);
  });

  // Otherwise the provider remembers the account and the next sign-in never asks for another one.
  it.each([
    ['unverified', false, 'email_not_verified'],
    ['not invited', true, 'not_registered'],
  ])('ends the provider session of an account that is %s', async (_case, emailVerified, error) => {
    const s = await setup();
    const { response, state } = await beginLogin(s);
    const identity = { issuer: testIssuer, subject: 'sub-unknown', email: 'x@entidad.gov.co' };
    const code = s.identity.issueCode({ ...identity, emailVerified });

    const done = await callback(
      s,
      `code=${code}&state=${state}`,
      cookiePair(response, '__Host-login'),
    );

    expect(done.headers.location).toBe(`${publicOrigin}/?login_error=${error}`);
    expect(s.identity.endedSessions).toEqual(['sub-unknown']);
  });

  it('keeps the provider session of who gets in', async () => {
    const s = await setup();

    await login(s);

    expect(s.identity.endedSessions).toEqual([]);
  });

  // ZITADEL hands out no refresh token without offline_access: the browser goes through its logout.
  it('sends the browser through the provider logout when the session cannot be ended server side', async () => {
    const s = await setup();
    s.identity.control.endSessionFails = true;

    const { done, session } = await login(s, 'sub-unknown');

    expect(done.statusCode).toBe(302);
    expect(done.headers.location).toBe(
      'https://idp.test/logout?client_id=control-interno-api&login_error=email_not_verified',
    );
    expect(session).toBeUndefined();
    expect(s.platform.store.sessions).toEqual([]);
  });

  it('still refuses when the provider is unreachable for both ways of signing out', async () => {
    const s = await setup();
    const { response, state } = await beginLogin(s);
    const code = s.identity.issueCode({ issuer: testIssuer, subject: 'sub-unknown' });
    s.identity.control.endSessionFails = true;
    s.identity.control.unavailable = true;

    const done = await callback(
      s,
      `code=${code}&state=${state}`,
      cookiePair(response, '__Host-login'),
    );

    expect(done.statusCode).toBe(302);
    expect(done.headers.location).toBe(`${publicOrigin}/?login_error=email_not_verified`);
  });
});

describe('activity log of the session', () => {
  it('records platform:session:started with the correlation id of the callback response', async () => {
    const s = await setup();

    const { done } = await login(s);

    expect(s.platform.store.activityEntries).toEqual([
      expect.objectContaining({
        entityId: s.ana.entityId,
        recordedBy: s.ana.userId,
        origin: 'user',
        action: 'platform:session:started',
        correlationId: done.headers['x-correlation-id'],
      }),
    ]);
  });

  it('records nothing when the identity has no registered user', async () => {
    const s = await setup();

    await login(s, 'sub-unknown');

    expect(s.platform.store.activityEntries).toEqual([]);
  });

  it('answers 500 without a session cookie when the activity log fails (fails closed)', async () => {
    const s = await setup();
    s.platform.activityLog.record = () => Promise.reject(new Error('activity log down'));

    const { done, session } = await login(s);

    expect(done.statusCode).toBe(500);
    expect(done.json()).toMatchObject({ status: 500, code: 'internal_error' });
    expect(session).toBeUndefined();
  });

  it('records platform:session:ended with the correlation id of the logout response', async () => {
    const s = await setup();
    const cookie = await loggedIn(s);

    const response = await logout(s, { cookie, origin: publicOrigin });
    await logout(s, { cookie, origin: publicOrigin });

    expect(s.platform.store.activityEntries.map((e) => e.action)).toEqual([
      'platform:session:started',
      'platform:session:ended',
    ]);
    expect(s.platform.store.activityEntries[1]).toMatchObject({
      recordedBy: s.ana.userId,
      correlationId: response.headers['x-correlation-id'],
    });
  });
});

describe('GET /api/me', () => {
  it.each([
    ['no cookie', undefined],
    ['an unknown token', `__Host-session=${'a'.repeat(43)}`],
    ['a malformed token', '__Host-session=not-a-token'],
  ])('answers 401 problem details and clears the cookie with %s', async (_case, cookie) => {
    const s = await setup();

    const response = await me(s, cookie);

    expect(response.statusCode).toBe(401);
    expect(response.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(response.json()).toMatchObject({ status: 401, code: 'unauthenticated' });
    expect(isCleared(setCookie(response, '__Host-session'))).toBe(true);
  });

  it('returns the actor of the session, in its own entity', async () => {
    const s = await setup();
    const cookie = await loggedIn(s);

    const response = await me(s, cookie);

    expect(response.statusCode).toBe(200);
    const actor = actorSchema.parse(response.json());
    expect(actor).toEqual({
      userId: s.ana.userId,
      entityId: s.ana.entityId,
      displayName: 'sub-ana',
      capabilities: [
        'audits:access',
        'audits:audit:create',
        'audits:audit:read',
        'audits:audit:update',
        'audits:participant:assign',
      ],
      modules: ['audits'],
    });
  });

  it('answers 401 once the session is idle for 30 minutes', async () => {
    const s = await setup();
    const cookie = await loggedIn(s);

    s.clock.advanceMinutes(30);

    expect((await me(s, cookie)).statusCode).toBe(401);
    expect(s.platform.store.sessions).toEqual([]);
  });
});

describe('POST /api/auth/logout', () => {
  it.each([
    ['without Origin', {}],
    ['from another origin', { origin: 'https://evil.example' }],
  ])('answers 403 %s and keeps the session', async (_case, headers) => {
    const s = await setup();
    const cookie = await loggedIn(s);

    const response = await logout(s, { cookie, ...headers });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ status: 403, code: 'forbidden_origin' });
    expect(s.platform.store.sessions).toHaveLength(1);
  });

  it('ends the session, clears the cookie and returns the provider logout URL, idempotently', async () => {
    const s = await setup();
    const cookie = await loggedIn(s);

    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await logout(s, { cookie, origin: publicOrigin });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        logoutUrl: 'https://idp.test/logout?client_id=control-interno-api',
      });
      expect(isCleared(setCookie(response, '__Host-session'))).toBe(true);
      expect(s.platform.store.sessions).toEqual([]);
    }
    expect((await me(s, cookie)).statusCode).toBe(401);
  });
});

describe('rate limits per IP', () => {
  it('answers 429 problem details with Retry-After after 20 auth requests in a minute', async () => {
    const s = await setup();

    const responses = [];
    for (let i = 0; i < 21; i++) responses.push((await beginLogin(s)).response);

    expect(responses.slice(0, 20).every((r) => r.statusCode === 302)).toBe(true);
    const limited = responses[20];
    expect(limited?.statusCode).toBe(429);
    expect(limited?.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(limited?.json()).toMatchObject({ status: 429, code: 'rate_limited' });
    expect(Number(limited?.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('answers 429 after 300 requests in a minute anywhere else', async () => {
    const s = await setup();

    const statuses = [];
    for (let i = 0; i < 301; i++) {
      statuses.push((await s.app.inject({ method: 'GET', url: '/health' })).statusCode);
    }

    expect(statuses.slice(0, 300).every((status) => status === 200)).toBe(true);
    expect(statuses[300]).toBe(429);
  });
});

describe('correlation id and logs', () => {
  it('echoes a valid x-correlation-id and replaces an invalid one', async () => {
    const s = await setup();

    const kept = await s.app.inject({
      method: 'GET',
      url: '/health',
      headers: { 'x-correlation-id': 'req-0123456789' },
    });
    const replaced = await s.app.inject({
      method: 'GET',
      url: '/health',
      headers: { 'x-correlation-id': 'bad id; drop table' },
    });

    expect(kept.headers['x-correlation-id']).toBe('req-0123456789');
    expect(replaced.headers['x-correlation-id']).toMatch(/^[A-Za-z0-9-]{8,64}$/);
    expect(replaced.headers['x-correlation-id']).not.toBe('bad id; drop table');
  });

  it('logs the correlation id and never the cookies, set-cookie or the callback query', async () => {
    const s = await setup();
    const { response, state } = await beginLogin(s);
    const code = s.identity.issueCode({ issuer: testIssuer, subject: 'sub-ana' });

    const done = await s.app.inject({
      method: 'GET',
      url: `/api/auth/callback?code=${code}&state=${state}`,
      headers: {
        cookie: cookiePair(response, '__Host-login'),
        authorization: 'Bearer leaked-token',
        'x-correlation-id': 'callback-correlation-1',
      },
    });
    const token = cookiePair(done, '__Host-session').split('=')[1] ?? '';
    await me(s, cookiePair(done, '__Host-session'));

    const output = s.logs.join('');
    expect(output).toContain('"correlationId":"callback-correlation-1"');
    for (const secret of [code, state, token, 'leaked-token', '__Host-login', 'set-cookie']) {
      expect(output).not.toContain(secret);
    }
  });
});

describe('errors as problem details', () => {
  it('answers 500 without the internal message', async () => {
    const s = await setup();
    s.app.get('/test/boom', () => {
      throw new Error('connection string postgres://secret@db');
    });

    const response = await s.app.inject({ method: 'GET', url: '/test/boom' });

    expect(response.statusCode).toBe(500);
    expect(response.headers['content-type']).toMatch(/^application\/problem\+json/);
    const body = response.json<Record<string, unknown>>();
    expect(body).toMatchObject({
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
      code: 'internal_error',
      correlationId: response.headers['x-correlation-id'],
    });
    expect(body).not.toHaveProperty('detail');
    expect(response.body).not.toContain('secret');
  });

  it('answers 400 with the invalid fields when a body does not match its Zod schema', async () => {
    const s = await setup();
    s.app
      .withTypeProvider<ZodTypeProvider>()
      .post(
        '/test/echo',
        { schema: { body: z.object({ name: z.string().min(1) }) } },
        (request) => request.body,
      );

    const response = await s.app.inject({
      method: 'POST',
      url: '/test/echo',
      headers: { origin: publicOrigin },
      payload: { name: '' },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      status: 400,
      code: 'validation_failed',
      errors: [{ field: 'body.name' }],
    });
  });

  it('answers 404 problem details for an unknown route', async () => {
    const s = await setup();

    const response = await s.app.inject({ method: 'GET', url: '/api/nothing-here' });

    expect(response.statusCode).toBe(404);
    expect(response.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(response.json()).toMatchObject({ status: 404, code: 'not_found' });
    expect(response.headers['x-correlation-id']).toBeDefined();
  });
});

describe('security headers', () => {
  it('sends the helmet headers with a CSP that allows nothing', async () => {
    const s = await setup();

    const response = await s.app.inject({ method: 'GET', url: '/health' });

    expect(response.json()).toEqual({ status: 'ok' });
    expect(response.headers['content-security-policy']).toBe(
      "default-src 'none';frame-ancestors 'none'",
    );
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['strict-transport-security']).toMatch(/max-age=\d+/);
    expect(response.headers['x-frame-options']).toBe('DENY');
    expect(response.headers['x-powered-by']).toBeUndefined();
  });
});
