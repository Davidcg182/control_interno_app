import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { acceptInvitation } from './accept-invitation.ts';
import { inviteMember } from './invite-member.ts';
import { revokeInvitation } from './revoke-invitation.ts';
import { testIssuer } from './testing/sessions.ts';
import { createTeamFixture } from './testing/team-fixture.ts';

async function setup() {
  const team = createTeamFixture();
  const entityId = await team.plantTeamEntity('Itagüí');
  const head = await team.plantMember(entityId, 'Jefe de Control', 'jefe');
  const invite = async (role = 'Auditor') => {
    const userId = newId();
    const invited = await inviteMember(team.deps, {
      actor: head,
      userId,
      name: 'Luis',
      email: 'luis@itagui.gov.co',
      roleId: team.roleIdOf(entityId, role),
    });
    if (!invited.ok) throw new Error(invited.error);
    return userId;
  };
  const revoke = (userId: string, actor = head) => revokeInvitation(team.deps, { actor, userId });
  return { team, entityId, head, invite, revoke };
}

describe('revokeInvitation', () => {
  it('lets nobody in with it, frees the email and records it', async () => {
    const { team, head, invite, revoke } = await setup();
    const userId = await invite();

    const subject = team.subjectOf(userId) ?? '';

    expect(await revoke(userId)).toEqual({ ok: true, value: { account: 'synced' } });

    expect(team.userOf(userId)).toBeUndefined();
    expect(
      await acceptInvitation(team.deps, {
        issuer: testIssuer,
        subject,
        emailVerified: true,
      }),
    ).toEqual({ ok: false, error: 'no_invitation' });
    expect(team.platform.store.activityEntries.at(-1)).toMatchObject({
      recordedBy: head.userId,
      action: 'platform:invitation:revoked',
      subject: { type: 'user', id: userId },
    });
    await expect(invite()).resolves.toEqual(expect.any(String));
  });

  it('does not revoke an account, a missing user or an invitation of another entity', async () => {
    const { team, head, invite, revoke } = await setup();
    const userId = await invite();
    const other = await team.plantTeamEntity('Envigado');
    const otherHead = await team.plantMember(other, 'Jefe de Control', 'otro');

    expect(await revoke(head.userId)).toEqual({ ok: false, error: 'not_found' });
    expect(await revoke(newId())).toEqual({ ok: false, error: 'not_found' });
    expect(await revoke(userId, otherHead)).toEqual({ ok: false, error: 'not_found' });
    expect(team.userOf(userId)?.status).toBe('invited');
  });

  it('forbids without platform:user:invite and refuses over a higher role', async () => {
    const { team, entityId, invite, revoke } = await setup();
    const userId = await invite('Jefe de Control');
    const auditor = await team.plantMember(entityId, 'Auditor', 'ana');
    const clerk = await team.plantCustomMember(entityId, 'clerk', [
      'audits:access',
      'platform:user:invite',
    ]);

    expect(await revoke(userId, auditor)).toEqual({ ok: false, error: 'forbidden' });
    expect(await revoke(userId, clerk)).toEqual({ ok: false, error: 'cannot_grant_role' });
  });

  it('removes the account nobody verified, so the email can be invited again', async () => {
    const { team, invite, revoke } = await setup();
    await revoke(await invite());
    expect(team.identity.store).toEqual([]);

    await invite();

    expect(team.identity.store).toHaveLength(1);
    expect(team.identity.activationsSent).toHaveLength(2);
  });

  it('disables the account of who already verified it, and adopts it when invited again', async () => {
    const { team, invite, revoke } = await setup();
    const userId = await invite();
    const subject = team.subjectOf(userId) ?? '';
    team.identity.activate(subject);

    await revoke(userId);
    expect(team.identity.store).toMatchObject([{ subject, enabled: false }]);

    const again = await invite();
    expect(team.identity.store).toMatchObject([{ subject, enabled: true }]);
    expect(team.subjectOf(again)).toBe(subject);
  });

  it.each(['find', 'remove'] as const)(
    'revokes all the same when the provider fails to %s, and says so',
    async (operation) => {
      const { team, invite, revoke } = await setup();
      const userId = await invite();
      team.identity.control.failing = [operation];

      expect(await revoke(userId)).toEqual({ ok: true, value: { account: 'failed' } });

      expect(team.userOf(userId)).toBeUndefined();
      expect(team.actions().at(-1)).toBe('platform:invitation:revoked');
    },
  );

  it('revokes an invitation that never got an account', async () => {
    const { team, invite, revoke } = await setup();
    team.identity.breakDown();
    const userId = await invite();

    expect(await revoke(userId)).toEqual({ ok: true, value: { account: 'synced' } });
  });
});
