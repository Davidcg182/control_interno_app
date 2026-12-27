import { newId } from '@app/kernel/id';
import { err, ok } from '@app/kernel/result';
import { describe, expect, it } from 'vitest';
import { ensureAccount } from './ensure-account.ts';
import { inviteMember } from './invite-member.ts';
import { createTeamFixture } from './testing/team-fixture.ts';

const email = 'luis@itagui.gov.co';

// An invitation whose account was never created: the provider was down when it was sent.
async function setup() {
  const team = createTeamFixture();
  const entityId = await team.plantTeamEntity('Itagüí');
  const head = await team.plantMember(entityId, 'Jefe de Control', 'jefe');
  const userId = newId();
  team.identity.breakDown();
  await inviteMember(team.deps, {
    actor: head,
    userId,
    name: 'Luis',
    email,
    roleId: team.roleIdOf(entityId, 'Auditor'),
  });
  team.identity.control.failing = [];
  const ensure = () => ensureAccount(team.deps, { entityId, userId, email });
  return { team, entityId, userId, ensure, accounts: team.identity.store };
}

describe('ensureAccount', () => {
  it('creates the account, links it to the invited person and asks for the link', async () => {
    const { team, userId, ensure, accounts } = await setup();

    expect(await ensure()).toEqual(ok('sent'));

    expect(accounts).toMatchObject([{ email, emailVerified: false, enabled: true }]);
    expect(team.subjectOf(userId)).toBe(accounts[0]?.subject);
    expect(team.identity.activationsSent).toEqual([email]);
  });

  // Somebody else may have opened it with a password of their own.
  it('replaces an account nobody verified by a new one', async () => {
    const { team, userId, ensure, accounts } = await setup();
    const squatted = team.identity.plant({ email, hasPassword: true });

    expect(await ensure()).toEqual(ok('sent'));

    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({ email, hasPassword: false });
    expect(accounts[0]?.subject).not.toBe(squatted.subject);
    expect(team.subjectOf(userId)).toBe(accounts[0]?.subject);
  });

  it('replaces it also when an earlier attempt linked it and then failed', async () => {
    const { team, userId, ensure, accounts } = await setup();
    const squatted = team.identity.plant({ email, hasPassword: true });
    team.identity.control.failing = ['remove'];
    expect(await ensure()).toEqual(err('identity_unavailable'));
    expect(team.subjectOf(userId)).toBe(squatted.subject);
    team.identity.control.failing = [];

    expect(await ensure()).toEqual(ok('sent'));

    expect(accounts).toHaveLength(1);
    expect(accounts[0]?.subject).not.toBe(squatted.subject);
  });

  it('adopts a verified account, and enables it if it was disabled', async () => {
    const { team, userId, ensure, accounts } = await setup();
    const own = { email, emailVerified: true, hasPassword: true, enabled: false };
    const { subject } = team.identity.plant(own);

    expect(await ensure()).toEqual(ok('already_activated'));

    expect(accounts).toEqual([{ ...own, subject, enabled: true }]);
    expect(team.subjectOf(userId)).toBe(subject);
    expect(team.identity.activationsSent).toEqual([]);
  });

  it.each([true, false])(
    'never touches the account of another person of the platform (verified: %s)',
    async (emailVerified) => {
      const { team, userId, ensure, accounts } = await setup();
      const taken = { subject: 'jefe', email, emailVerified, enabled: false, hasPassword: true };
      team.identity.plant(taken);

      expect(await ensure()).toEqual(err('account_conflict'));

      expect(accounts).toEqual([taken]);
      expect(team.subjectOf(userId)).toBeUndefined();
    },
  );

  it('creates another one when the linked account no longer exists', async () => {
    const { team, userId, ensure, accounts } = await setup();
    await ensure();
    accounts.splice(0);

    expect(await ensure()).toEqual(ok('sent'));

    expect(accounts).toHaveLength(1);
    expect(team.subjectOf(userId)).toBe(accounts[0]?.subject);
  });

  it.each(['find', 'create', 'sendActivation'] as const)(
    'reports a provider that fails to %s, and completes it later with a single account',
    async (operation) => {
      const { team, ensure, accounts } = await setup();
      team.identity.control.failing = [operation];
      expect(await ensure()).toEqual(err('identity_unavailable'));
      team.identity.control.failing = [];

      expect(await ensure()).toEqual(ok('sent'));

      expect(accounts).toHaveLength(1);
      expect(team.identity.activationsSent).toEqual([email]);
    },
  );

  it('reports a provider that fails to enable the adopted account', async () => {
    const { team, ensure } = await setup();
    team.identity.plant({ email, emailVerified: true, enabled: false });
    team.identity.control.failing = ['setEnabled'];

    expect(await ensure()).toEqual(err('identity_unavailable'));
  });
});
