import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { resolveActor } from './resolve-actor.ts';
import { setMemberStatus } from './set-member-status.ts';
import { testIssuer } from './testing/sessions.ts';
import { createTeamFixture } from './testing/team-fixture.ts';

async function setup() {
  const team = createTeamFixture();
  const entityId = await team.plantTeamEntity('Itagüí');
  const head = await team.plantMember(entityId, 'Jefe de Control', 'jefe');
  const ana = await team.plantMember(entityId, 'Auditor', 'ana');
  const account = team.identity.plant({
    subject: 'ana',
    email: 'ana@itagui.gov.co',
    emailVerified: true,
    hasPassword: true,
  });
  const set = (userId: string, status: 'active' | 'disabled', actor = head) =>
    setMemberStatus(team.deps, { actor, userId, status });
  const resolveAna = () => resolveActor(team.deps, { issuer: testIssuer, subject: 'ana' });
  return { team, entityId, head, ana, account, set, resolveAna };
}

describe('setMemberStatus', () => {
  it('takes access away from a disabled user and gives it back when enabled', async () => {
    const { team, ana, account, set, resolveAna } = await setup();
    const synced = { ok: true, value: { account: 'synced' } };

    expect(await set(ana.userId, 'disabled')).toEqual(synced);
    expect(account.enabled).toBe(false);
    expect(await resolveAna()).toEqual({ ok: false, error: 'unknown_identity' });
    expect(await set(ana.userId, 'active')).toEqual(synced);
    expect(account.enabled).toBe(true);

    expect((await resolveAna()).ok).toBe(true);
    expect(team.actions()).toEqual(['platform:user:disabled', 'platform:user:enabled']);
  });

  it('records nothing when the status does not change', async () => {
    const { team, ana, set } = await setup();

    expect((await set(ana.userId, 'active')).ok).toBe(true);
    expect(team.actions()).toEqual([]);
  });

  it('keeps one active head of control', async () => {
    const { team, head, set } = await setup();

    expect(await set(head.userId, 'disabled')).toEqual({
      ok: false,
      error: 'last_admin_required',
    });
    expect(team.userOf(head.userId)?.status).toBe('active');
  });

  it('does not enable a third head of control', async () => {
    const { team, entityId, set } = await setup();
    const second = await team.plantMember(entityId, 'Jefe de Control', 'jefa');
    await set(second.userId, 'disabled');
    await team.plantMember(entityId, 'Jefe de Control', 'relevo');

    expect(await set(second.userId, 'active')).toEqual({
      ok: false,
      error: 'admin_limit_reached',
    });
  });

  it('forbids without platform:user:disable and refuses over a higher role', async () => {
    const { team, entityId, head, ana, set } = await setup();
    const clerk = await team.plantCustomMember(entityId, 'clerk', [
      'audits:access',
      'platform:user:disable',
    ]);

    expect(await set(head.userId, 'disabled', ana)).toEqual({ ok: false, error: 'forbidden' });
    expect(await set(ana.userId, 'disabled', clerk)).toEqual({
      ok: false,
      error: 'cannot_grant_role',
    });
  });

  it('answers not_found to a member of another entity or a missing one', async () => {
    const { team, set } = await setup();
    const other = await team.plantTeamEntity('Envigado');
    const stranger = await team.plantMember(other, 'Auditor', 'otro');

    for (const userId of [stranger.userId, newId()]) {
      expect(await set(userId, 'disabled')).toEqual({ ok: false, error: 'not_found' });
    }
    expect(team.userOf(stranger.userId)?.status).toBe('active');
  });

  it('disables the account but never removes it, not even an unverified one', async () => {
    const { team, ana, account, set } = await setup();
    account.emailVerified = false;

    await set(ana.userId, 'disabled');

    expect(team.identity.store).toMatchObject([{ subject: 'ana', enabled: false }]);
  });

  it.each([
    ['disabled', 'active', 'platform:user:disabled'],
    ['active', 'disabled', 'platform:user:enabled'],
  ] as const)(
    'applies %s although the provider is down, and repeating it completes the account',
    async (status, before, action) => {
      const { team, ana, account, set } = await setup();
      if (before === 'disabled') await set(ana.userId, 'disabled');
      team.identity.control.failing = ['setEnabled'];

      expect(await set(ana.userId, status)).toEqual({ ok: true, value: { account: 'failed' } });
      expect(team.userOf(ana.userId)?.status).toBe(status);
      expect(account.enabled).toBe(before === 'active');
      const recorded = team.actions();
      expect(recorded.at(-1)).toBe(action);

      team.identity.control.failing = [];
      expect(await set(ana.userId, status)).toEqual({ ok: true, value: { account: 'synced' } });
      expect(account.enabled).toBe(status === 'active');
      expect(team.actions()).toEqual(recorded);
    },
  );

  it('has nothing to update at the provider for who has no account there', async () => {
    const { team, entityId, set } = await setup();
    const luis = await team.plantMember(entityId, 'Auditor', 'luis');

    for (const status of ['disabled', 'active'] as const) {
      expect(await set(luis.userId, status)).toEqual({ ok: true, value: { account: 'synced' } });
    }
  });
});
