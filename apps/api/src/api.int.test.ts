import { ownerPool, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { actorSchema } from '@app/platform/contracts';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.ts';
import { composePlatform } from './composition-root.ts';
import { createFakeIdentityProvider } from './identity/testing/fake-identity-provider.ts';

const issuer = 'https://idp.test/realms/control-interno';
const publicOrigin = 'https://control-interno.test';
const { db, close } = runtimeDatabase();
const owner = ownerPool();
const platform = composePlatform(db);
const identity = createFakeIdentityProvider();
const app = buildApp({
  config: { publicOrigin, cookieSecret: 's'.repeat(32), logLevel: 'warn', trustProxy: false },
  identityProvider: identity.provider,
  sessions: platform,
});

afterAll(async () => {
  await app.close();
  await close();
  await owner.end();
});

async function plantAuditor(name: string) {
  const entity = await platform.provisionEntity({ name });
  if (!entity.ok) throw new Error(entity.error);
  const { entityId } = entity.value;
  const roleId = await platform.roleIdByName({ entityId, name: 'Auditor' });
  if (!roleId) throw new Error('Auditor role missing');
  const subject = newId();
  const user = await platform.registerUser({
    entityId,
    displayName: `Auditor de ${name}`,
    issuer,
    subject,
    roleIds: [roleId],
  });
  if (!user.ok) throw new Error(user.error);
  return { entityId, userId: user.value.userId, subject };
}

const sessionCookieOf = (response: LightMyRequestResponse) =>
  [response.headers['set-cookie'] ?? []]
    .flat()
    .find((cookie) => cookie.startsWith('__Host-session='))
    ?.split(';')[0] ?? '';

async function login(subject: string): Promise<string> {
  const start = await app.inject({ method: 'GET', url: '/api/auth/login' });
  const state = new URL(String(start.headers.location)).searchParams.get('state') ?? '';
  const loginCookie = [start.headers['set-cookie'] ?? []].flat()[0]?.split(';')[0] ?? '';
  const code = identity.issueCode({ issuer, subject });
  const done = await app.inject({
    method: 'GET',
    url: `/api/auth/callback?code=${code}&state=${state}`,
    headers: { cookie: loginCookie },
  });
  return sessionCookieOf(done);
}

const me = (cookie: string) => app.inject({ method: 'GET', url: '/api/me', headers: { cookie } });

const activityOf = async (userId: string) => {
  const { rows } = await owner.query<{ action: string; subject_type: string }>(
    'select action, subject_type from activity_log_entries where recorded_by = $1 order by occurred_at, id',
    [userId],
  );
  return rows;
};

const sessionRowsOf = async (userId: string) => {
  const { rows } = await owner.query('select id from sessions where user_id = $1', [userId]);
  return rows.length;
};

describe('API over the real composition root (two municipalities)', () => {
  it('resolves each auditor to its own entity, ends a disabled user at once and logs out', async () => {
    const a = await plantAuditor('Alcaldía A');
    const b = await plantAuditor('Alcaldía B');

    const cookieA = await login(a.subject);
    const cookieB = await login(b.subject);
    const actorA = actorSchema.parse((await me(cookieA)).json());
    const actorB = actorSchema.parse((await me(cookieB)).json());

    expect(actorA).toEqual({
      userId: a.userId,
      entityId: a.entityId,
      capabilities: ['audits:access', 'audits:audit:create', 'audits:audit:read'],
      modules: ['audits'],
    });
    expect(actorB.entityId).toBe(b.entityId);
    expect(await sessionRowsOf(a.userId)).toBe(1);

    await platform.disableUser({ entityId: a.entityId, userId: a.userId });
    expect((await me(cookieA)).statusCode).toBe(401);
    expect(await sessionRowsOf(a.userId)).toBe(0);

    const logout = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie: cookieB, origin: publicOrigin },
    });
    expect(logout.statusCode).toBe(200);
    expect(await sessionRowsOf(b.userId)).toBe(0);
    expect((await me(cookieB)).statusCode).toBe(401);
    expect(await activityOf(b.userId)).toEqual([
      { action: 'platform:session:started', subject_type: 'session' },
      { action: 'platform:session:ended', subject_type: 'session' },
    ]);
  });
});
