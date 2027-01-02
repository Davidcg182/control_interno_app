import { newId } from '@app/kernel/id';
import { describe, expect, it, vi } from 'vitest';
import { disableUser } from './disable-user.ts';
import { inviteMember } from './invite-member.ts';
import { createTeamFixture, days } from './testing/team-fixture.ts';

async function setup() {
  const team = createTeamFixture();
  const entityId = await team.plantTeamEntity('Itagüí');
  const head = await team.plantMember(entityId, 'Jefe de Control', 'jefe');
  const invite = (
    overrides: Partial<Parameters<typeof inviteMember>[1]> & { role?: string } = {},
  ) => {
    const { role = 'Auditor', ...input } = overrides;
    return inviteMember(team.deps, {
      actor: head,
      userId: newId(),
      name: '  Luis Pérez ',
      email: ' Luis.Perez@Itagui.GOV.co ',
      roleId: team.roleIdOf(entityId, role),
      ...input,
    });
  };
  return { team, entityId, head, invite };
}

describe('inviteMember', () => {
  it('leaves an invitation that expires in seven days and records it without personal data', async () => {
    const { team, entityId, head, invite } = await setup();
    const userId = newId();

    const result = await invite({ userId, correlationId: 'req-0123456789' });

    expect(result).toEqual({ ok: true, value: { userId, emailStatus: 'sent' } });
    const invited = team.userOf(userId);
    expect(invited && [invited.displayName, invited.email, invited.status]).toEqual([
      'Luis Pérez',
      'luis.perez@itagui.gov.co',
      'invited',
    ]);
    expect(invited?.invitationExpiresAt).toEqual(new Date('2026-12-09T08:00:00Z'));
    expect(team.platform.store.assignments).toContainEqual({
      entityId,
      userId,
      roleId: team.roleIdOf(entityId, 'Auditor'),
    });
    expect(team.platform.store.activityEntries).toEqual([
      {
        id: userId,
        entityId,
        recordedBy: head.userId,
        origin: 'user',
        action: 'platform:user:invited',
        subject: { type: 'user', id: userId },
        correlationId: 'req-0123456789',
        occurredAt: expect.any(Date) as Date,
      },
    ]);
  });

  it('completes a retry with the same user id without a second invitation', async () => {
    const { team, invite } = await setup();
    const userId = newId();
    await invite({ userId });

    const retried = await invite({ userId });

    expect(retried).toEqual({ ok: true, value: { userId, emailStatus: 'sent' } });
    expect(team.platform.store.users).toHaveLength(2);
    expect(team.actions()).toEqual(['platform:user:invited']);
  });

  it('records on the retry what a failed activity log left out', async () => {
    const { team, invite } = await setup();
    const userId = newId();
    const down = vi.spyOn(team.deps.activityLog, 'record').mockRejectedValue(new Error('log down'));
    await expect(invite({ userId })).rejects.toThrow('log down');
    down.mockRestore();

    await invite({ userId });

    expect(team.actions()).toEqual(['platform:user:invited']);
  });

  it('forbids an actor without platform:user:invite', async () => {
    const { team, entityId, invite } = await setup();
    const auditor = await team.plantMember(entityId, 'Auditor', 'ana');

    expect(await invite({ actor: auditor })).toEqual({ ok: false, error: 'forbidden' });
  });

  it('refuses to hand out capabilities the actor does not have', async () => {
    const { team, entityId, invite } = await setup();
    const clerk = await team.plantCustomMember(entityId, 'clerk', [
      'audits:access',
      'audits:audit:read',
      'audits:checklist:update',
      'platform:user:invite',
    ]);

    expect(await invite({ actor: clerk, role: 'Jefe de Control' })).toEqual({
      ok: false,
      error: 'cannot_grant_role',
    });
    expect((await invite({ actor: clerk, role: 'Auxiliar' })).ok).toBe(true);
  });

  it('does not know a role of another entity', async () => {
    const { team, invite } = await setup();
    const other = await team.plantTeamEntity('Envigado');

    expect(await invite({ roleId: team.roleIdOf(other, 'Auditor') })).toEqual({
      ok: false,
      error: 'unknown_role',
    });
  });

  it.each([
    ['name', { name: '   ' }, 'empty_display_name'],
    ['email', { email: 'luis' }, 'invalid_email'],
  ])('rejects an invalid %s and saves nothing', async (_field, input, error) => {
    const { team, invite } = await setup();

    expect(await invite(input)).toEqual({ ok: false, error });
    expect(team.platform.store.users).toHaveLength(1);
  });

  it.each(['active', 'disabled', 'invited'])(
    'registers an email once on the platform, also when the other account is %s',
    async (status) => {
      const { team, invite } = await setup();
      const other = await team.plantTeamEntity('Envigado');
      const since = team.clock.now();
      const taken = await team.plantMember(other, 'Auditor', 'luis.perez');
      if (status === 'disabled') await disableUser(team.deps, taken);
      if (status === 'invited') {
        const head = await team.plantMember(other, 'Jefe de Control', 'jefa');
        await invite({
          actor: head,
          email: 'marta@itagui.gov.co',
          roleId: team.roleIdOf(other, 'Auditor'),
        });
      }
      const email = status === 'invited' ? 'MARTA@itagui.gov.co' : 'luis.perez@itagui.gov.co';
      team.clock.advanceMinutes(days(1));
      const before = team.platform.store.users.length;

      const result = await invite({ email });

      expect(result).toEqual({
        ok: false,
        error: 'email_already_registered',
        registeredSince: since,
      });
      expect(team.platform.store.users).toHaveLength(before);
    },
  );

  it('releases the email of an expired invitation', async () => {
    const { team, invite } = await setup();
    const first = newId();
    await invite({ userId: first });
    team.clock.advanceMinutes(days(7));

    const again = await invite();

    expect(again.ok).toBe(true);
    expect(team.userOf(first)).toBeUndefined();
    expect(team.platform.store.assignments.filter((a) => a.userId === first)).toEqual([]);
  });

  it('allows a second head of control and rejects a third', async () => {
    const { team, invite } = await setup();
    const second = await invite({ role: 'Jefe de Control', email: 'b@itagui.gov.co' });

    const third = await invite({ role: 'Jefe de Control', email: 'c@itagui.gov.co' });

    expect(second.ok).toBe(true);
    expect(third).toEqual({ ok: false, error: 'admin_limit_reached' });
    expect(team.platform.store.users).toHaveLength(2);
  });

  it('frees the seat of a head whose invitation expired', async () => {
    const { team, invite } = await setup();
    await invite({ role: 'Jefe de Control', email: 'b@itagui.gov.co' });
    team.clock.advanceMinutes(days(7));

    expect((await invite({ role: 'Jefe de Control', email: 'c@itagui.gov.co' })).ok).toBe(true);
  });
});

describe('inviteMember email', () => {
  it('emails the invitee where to enter and that a link is coming, and marks the delivery sent', async () => {
    const { team, invite } = await setup();
    const userId = newId();

    const result = await invite({ userId });

    expect(result).toEqual({ ok: true, value: { userId, emailStatus: 'sent' } });
    expect(team.mailer.sent).toHaveLength(1);
    const [email] = team.mailer.sent;
    expect(email?.to).toBe('luis.perez@itagui.gov.co');
    expect(email?.subject).toBe('Invitación a Control Interno');
    expect(email?.text).toContain('Itagüí');
    expect(email?.text).toContain('Auditor');
    expect(email?.text).toContain('9 de diciembre de 2026');
    expect(email?.text).toContain('https://control-interno.test');
    expect(email?.text).toContain('Te llegará otro correo con un enlace para crear tu contraseña');
    expect(email?.text).not.toContain('regístrate');
    expect(email?.text).not.toContain('Luis');
    expect(team.platform.store.emailDeliveries).toEqual([
      expect.objectContaining({ id: userId, kind: 'invitation', status: 'sent', userId }),
    ]);
  });

  it('keeps the invitation when the email cannot be sent, and says so', async () => {
    const { team, invite } = await setup();
    const userId = newId();
    team.mailer.control.failing = 'mail_unavailable';

    const result = await invite({ userId });

    expect(result).toEqual({ ok: true, value: { userId, emailStatus: 'failed' } });
    expect(team.userOf(userId)?.status).toBe('invited');
    expect(team.platform.store.emailDeliveries).toEqual([
      expect.objectContaining({ id: userId, status: 'failed', failureCode: 'mail_unavailable' }),
    ]);
  });

  it('does not email twice when the same request is retried', async () => {
    const { team, invite } = await setup();
    const userId = newId();
    await invite({ userId });

    const retried = await invite({ userId });

    expect(retried).toEqual({ ok: true, value: { userId, emailStatus: 'sent' } });
    expect(team.mailer.sent).toHaveLength(1);
    expect(team.identity.activationsSent).toHaveLength(1);
    expect(team.identity.store).toHaveLength(1);
  });

  it('sends on the retry the email that failed the first time', async () => {
    const { team, invite } = await setup();
    const userId = newId();
    team.mailer.control.failing = 'mail_unavailable';
    await invite({ userId });
    team.mailer.control.failing = null;

    const retried = await invite({ userId });

    expect(retried).toEqual({ ok: true, value: { userId, emailStatus: 'sent' } });
    expect(team.mailer.sent).toHaveLength(1);
  });

  it('creates the account of the invitee and links it before they ever sign in', async () => {
    const { team, invite } = await setup();
    const userId = newId();

    await invite({ userId });

    const [account] = team.identity.store;
    expect(account?.email).toBe('luis.perez@itagui.gov.co');
    expect(team.subjectOf(userId)).toBe(account?.subject);
    expect(team.identity.activationsSent).toEqual(['luis.perez@itagui.gov.co']);
  });

  it('tells who already has a password to enter with it', async () => {
    const { team, invite } = await setup();
    team.identity.plant({
      email: 'luis.perez@itagui.gov.co',
      emailVerified: true,
      hasPassword: true,
    });

    await invite();

    expect(team.mailer.sent[0]?.text).toContain('con tu contraseña de siempre');
    expect(team.mailer.sent[0]?.text).not.toContain('enlace');
    expect(team.identity.activationsSent).toEqual([]);
  });

  it('keeps the invitation without emailing when the provider is down, until it is retried', async () => {
    const { team, invite } = await setup();
    const userId = newId();
    team.identity.breakDown();

    const failed = await invite({ userId });

    expect(failed).toEqual({ ok: true, value: { userId, emailStatus: 'failed' } });
    expect(team.mailer.sent).toEqual([]);
    expect(team.platform.store.emailDeliveries).toEqual([
      expect.objectContaining({ status: 'failed', failureCode: 'identity_unavailable' }),
    ]);
    team.identity.control.failing = [];
    expect(await invite({ userId })).toEqual({ ok: true, value: { userId, emailStatus: 'sent' } });
    expect(team.identity.store).toHaveLength(1);
  });

  it('fails the delivery when the account with that email is of another person', async () => {
    const { team, invite } = await setup();
    team.identity.plant({ subject: 'jefe', email: 'luis.perez@itagui.gov.co' });

    expect(await invite()).toMatchObject({ ok: true, value: { emailStatus: 'failed' } });

    expect(team.platform.store.emailDeliveries[0]?.failureCode).toBe('account_conflict');
    expect(team.mailer.sent).toEqual([]);
  });
});
