import { describe, expect, it, vi } from 'vitest';
import { disableUser } from './disable-user.ts';
import { resumeSession } from './resume-session.ts';
import { startSession } from './start-session.ts';
import { testCatalogs } from './testing/catalogs.ts';
import { createInMemoryPlatform } from './testing/in-memory-platform.ts';
import { fakeClock, plantActiveUser, testIssuer } from './testing/sessions.ts';

describe('resumeSession', () => {
  const setup = () => {
    const platform = createInMemoryPlatform();
    const clock = fakeClock();
    const deps = { ...platform, catalogs: testCatalogs, now: clock.now };
    const login = async (subject: string) => {
      const result = await startSession(deps, { issuer: testIssuer, subject });
      if (!result.ok) throw new Error(result.error);
      return result.value.token;
    };
    const resume = (token: string) => resumeSession(deps, { token });
    return { platform, clock, login, resume };
  };

  it('returns the actor of the session, each in its own entity', async () => {
    const { platform, login, resume } = setup();
    const ana = await plantActiveUser(platform, 'A', 'sub-ana');
    const bea = await plantActiveUser(platform, 'B', 'sub-bea');
    const anaToken = await login('sub-ana');
    const beaToken = await login('sub-bea');

    const anaResumed = await resume(anaToken);
    const beaResumed = await resume(beaToken);

    if (!anaResumed.ok || !beaResumed.ok) throw new Error('expected both sessions to resume');
    expect(anaResumed.value.actor).toEqual({
      userId: ana.userId,
      entityId: ana.entityId,
      displayName: 'sub-ana',
      capabilities: [
        'audits:access',
        'audits:audit:read',
        'audits:audit:update',
        'audits:checklist:update',
        'audits:participant:assign',
      ],
      modules: ['audits'],
    });
    expect(beaResumed.value.actor.entityId).toBe(bea.entityId);
  });

  it.each([
    ['an empty token', ''],
    ['a too short token', 'abc'],
    ['a token with forbidden characters', `${'a'.repeat(42)}=`],
  ])('rejects %s without querying the store', async (_case, token) => {
    const { platform, resume } = setup();
    const lookup = vi.spyOn(platform.sessions, 'findByToken');

    expect(await resume(token)).toEqual({ ok: false, error: 'no_session' });
    expect(lookup).not.toHaveBeenCalled();
  });

  it('rejects a well-formed token nobody issued', async () => {
    const { resume } = setup();

    expect(await resume('a'.repeat(43))).toEqual({ ok: false, error: 'no_session' });
  });

  it('expires after 30 minutes without activity and deletes the session', async () => {
    const { platform, clock, login, resume } = setup();
    await plantActiveUser(platform, 'A', 'sub-ana');
    const token = await login('sub-ana');

    clock.advanceMinutes(29);
    expect((await resume(token)).ok).toBe(true);
    clock.advanceMinutes(30);

    expect(await resume(token)).toEqual({ ok: false, error: 'no_session' });
    expect(platform.store.sessions).toEqual([]);
  });

  it('expires 8 hours after login even with constant activity', async () => {
    const { platform, clock, login, resume } = setup();
    await plantActiveUser(platform, 'A', 'sub-ana');
    const token = await login('sub-ana');

    for (let minute = 0; minute < 8 * 60 - 20; minute += 20) {
      clock.advanceMinutes(20);
      expect((await resume(token)).ok).toBe(true);
    }
    clock.advanceMinutes(20);

    expect(await resume(token)).toEqual({ ok: false, error: 'no_session' });
    expect(platform.store.sessions).toEqual([]);
  });

  it('ends the session of a user disabled after login', async () => {
    const { platform, login, resume } = setup();
    const ana = await plantActiveUser(platform, 'A', 'sub-ana');
    const token = await login('sub-ana');

    await disableUser({ users: platform.users }, ana);

    expect(await resume(token)).toEqual({ ok: false, error: 'no_session' });
    expect(platform.store.sessions).toEqual([]);
  });

  it('renews the last activity at most once every 5 minutes', async () => {
    const { platform, clock, login, resume } = setup();
    await plantActiveUser(platform, 'A', 'sub-ana');
    const token = await login('sub-ana');
    const loginAt = clock.now();
    const touch = vi.spyOn(platform.sessions, 'touch');

    clock.advanceMinutes(4);
    await resume(token);
    expect(touch).not.toHaveBeenCalled();
    expect(platform.store.sessions[0]?.session.lastSeenAt).toEqual(loginAt);

    clock.advanceMinutes(2);
    await resume(token);
    expect(touch).toHaveBeenCalledTimes(1);
    expect(platform.store.sessions[0]?.session.lastSeenAt).toEqual(clock.now());
  });
});
