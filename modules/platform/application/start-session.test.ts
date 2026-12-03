import { describe, expect, it } from 'vitest';
import { disableUser } from './disable-user.ts';
import { startSession } from './start-session.ts';
import { testCatalogs } from './testing/catalogs.ts';
import { createInMemoryPlatform } from './testing/in-memory-platform.ts';
import { fakeClock, hashOf, plantActiveUser, testIssuer } from './testing/sessions.ts';

describe('startSession', () => {
  const setup = () => {
    const platform = createInMemoryPlatform();
    const clock = fakeClock();
    const start = (subject: string) =>
      startSession(
        { ...platform, catalogs: testCatalogs, now: clock.now },
        { issuer: testIssuer, subject },
      );
    return { platform, clock, start };
  };

  it('opens a session for a registered identity and stores only the hash of its token', async () => {
    const { platform, clock, start } = setup();
    const ana = await plantActiveUser(platform, 'A', 'sub-ana');

    const result = await start('sub-ana');

    if (!result.ok) throw new Error(result.error);
    const { token, actor } = result.value;
    expect(actor).toMatchObject({
      userId: ana.userId,
      entityId: ana.entityId,
      modules: ['audits'],
    });
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(platform.store.sessions).toHaveLength(1);
    const [stored] = platform.store.sessions;
    expect(stored?.tokenHash).toBe(hashOf(token));
    expect(JSON.stringify(stored)).not.toContain(token);
    expect(stored?.session).toMatchObject({
      entityId: ana.entityId,
      userId: ana.userId,
      issuer: testIssuer,
      subject: 'sub-ana',
      createdAt: clock.now(),
      lastSeenAt: clock.now(),
      expiresAt: new Date(clock.now().getTime() + 8 * 60 * 60_000),
    });
  });

  it('gives each login a new token', async () => {
    const { platform, start } = setup();
    await plantActiveUser(platform, 'A', 'sub-ana');

    const first = await start('sub-ana');
    const second = await start('sub-ana');

    expect(first.ok && second.ok && first.value.token !== second.value.token).toBe(true);
    expect(platform.store.sessions).toHaveLength(2);
  });

  it('rejects an unknown identity and stores nothing', async () => {
    const { platform, start } = setup();

    expect(await start('nobody')).toEqual({ ok: false, error: 'unknown_identity' });
    expect(platform.store.sessions).toEqual([]);
  });

  it('rejects a disabled user and stores nothing', async () => {
    const { platform, start } = setup();
    const ana = await plantActiveUser(platform, 'A', 'sub-ana');
    await disableUser({ users: platform.users }, ana);

    expect(await start('sub-ana')).toEqual({ ok: false, error: 'unknown_identity' });
    expect(platform.store.sessions).toEqual([]);
  });
});
