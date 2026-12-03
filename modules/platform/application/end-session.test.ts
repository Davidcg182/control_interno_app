import { describe, expect, it } from 'vitest';
import { endSession } from './end-session.ts';
import { purgeExpiredSessions } from './purge-expired-sessions.ts';
import { startSession } from './start-session.ts';
import { testCatalogs } from './testing/catalogs.ts';
import { createInMemoryPlatform } from './testing/in-memory-platform.ts';
import { fakeClock, plantActiveUser, testIssuer } from './testing/sessions.ts';

const setup = () => {
  const clock = fakeClock();
  const platform = createInMemoryPlatform({ now: clock.now });
  const login = async (subject: string) => {
    const result = await startSession(
      { ...platform, catalogs: testCatalogs, now: clock.now },
      { issuer: testIssuer, subject },
    );
    if (!result.ok) throw new Error(result.error);
    return result.value.token;
  };
  return { platform, clock, login };
};

describe('endSession', () => {
  it('deletes only the session of the token, and repeating it does not fail', async () => {
    const { platform, login } = setup();
    await plantActiveUser(platform, 'A', 'sub-ana');
    const token = await login('sub-ana');
    const other = await login('sub-ana');

    await endSession({ sessions: platform.sessions }, { token });
    await endSession({ sessions: platform.sessions }, { token });
    await endSession({ sessions: platform.sessions }, { token: 'not a token' });

    expect(platform.store.sessions.map((s) => s.tokenHash)).toHaveLength(1);
    expect(await platform.sessions.findByToken(other)).not.toBeNull();
    expect(await platform.sessions.findByToken(token)).toBeNull();
  });
});

describe('purgeExpiredSessions', () => {
  it('deletes idle or too old sessions of every entity and returns how many', async () => {
    const { platform, clock, login } = setup();
    await plantActiveUser(platform, 'A', 'sub-ana');
    await plantActiveUser(platform, 'B', 'sub-bea');
    await login('sub-ana');
    await login('sub-bea');
    clock.advanceMinutes(31);
    const fresh = await login('sub-ana');

    const purged = await purgeExpiredSessions({ sessions: platform.sessions });

    expect(purged).toBe(2);
    expect(platform.store.sessions).toHaveLength(1);
    expect(await platform.sessions.findByToken(fresh)).not.toBeNull();
  });
});
