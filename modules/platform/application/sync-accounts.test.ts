import { describe, expect, it } from 'vitest';
import type { IdentityAccounts } from './ports.ts';
import { syncAccounts } from './sync-accounts.ts';
import { createTeamFixture } from './testing/team-fixture.ts';

async function setup(people: number) {
  const team = createTeamFixture();
  const entityId = await team.plantTeamEntity('Itagüí');
  for (let i = 0; i < people; i++) {
    const subject = `auditor-${String(i)}`;
    await team.plantMember(entityId, 'Auditor', subject);
    team.identity.plant({ subject, email: `${subject}@itagui.gov.co`, emailVerified: true });
  }
  const calls = { total: 0, inFlight: 0, most: 0 };
  // Counts the people asked for, and refuses the listed ones.
  const counting = (refused: (subject: string) => boolean): IdentityAccounts => ({
    ...team.identity.accounts,
    find: async (by) => {
      calls.total += 1;
      calls.inFlight += 1;
      calls.most = Math.max(calls.most, calls.inFlight);
      await Promise.resolve();
      calls.inFlight -= 1;
      if ('subject' in by && refused(by.subject)) {
        return { ok: false, error: 'identity_unavailable' };
      }
      return team.identity.accounts.find(by);
    },
  });
  const sync = (refused: (subject: string) => boolean = () => false) =>
    syncAccounts({ ...team.deps, accounts: counting(refused) }, entityId, 'deactivated');
  const enabled = () => team.identity.store.filter((a) => a.enabled).map((a) => a.subject);
  return { calls, sync, enabled };
}

describe('syncAccounts', () => {
  it('follows everybody, at most five at a time', async () => {
    const { calls, sync, enabled } = await setup(12);

    expect(await sync()).toBe('synced');

    expect(enabled()).toEqual([]);
    expect(calls).toMatchObject({ total: 12, most: 5 });
  });

  it('goes on with the others when one account fails, and says so', async () => {
    const { sync, enabled } = await setup(12);

    expect(await sync((subject) => subject === 'auditor-1')).toBe('failed');

    expect(enabled()).toEqual(['auditor-1']);
  });

  it('stops after the first group when the provider is down, and repeating it completes it', async () => {
    const { calls, sync, enabled } = await setup(12);

    expect(await sync(() => true)).toBe('failed');
    expect(calls.total).toBe(5);
    expect(await sync()).toBe('synced');

    expect(enabled()).toEqual([]);
  });

  it('has nothing to do in an entity without people', async () => {
    const { calls, sync } = await setup(0);

    expect(await sync()).toBe('synced');
    expect(calls.total).toBe(0);
  });
});
