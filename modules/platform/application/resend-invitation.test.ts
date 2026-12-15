import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { inviteMember } from './invite-member.ts';
import { resendHeadInvitation, resendInvitation } from './resend-invitation.ts';
import { createTeamFixture, days } from './testing/team-fixture.ts';

async function setup() {
  const team = createTeamFixture();
  const entityId = await team.plantTeamEntity('Itagüí');
  const head = await team.plantMember(entityId, 'Jefe de Control', 'jefe');
  const invite = async (role = 'Auditor', email = 'luis@itagui.gov.co') => {
    const userId = newId();
    const invited = await inviteMember(team.deps, {
      actor: head,
      userId,
      name: 'Luis',
      email,
      roleId: team.roleIdOf(entityId, role),
    });
    if (!invited.ok) throw new Error(invited.error);
    return userId;
  };
  const resend = (
    userId: string,
    overrides: Partial<Parameters<typeof resendInvitation>[1]> = {},
  ) => resendInvitation(team.deps, { actor: head, userId, deliveryId: newId(), ...overrides });
  const deliveriesOf = (userId: string) =>
    team.platform.store.emailDeliveries
      .filter((d) => d.userId === userId)
      .map((d) => [d.id, d.status]);
  return { team, entityId, head, invite, resend, deliveriesOf };
}

describe('resendInvitation', () => {
  it('renews the seven days, replaces the previous email and records it', async () => {
    const { team, entityId, head, invite, resend, deliveriesOf } = await setup();
    const userId = await invite();
    team.clock.advanceMinutes(days(8));
    const deliveryId = newId();

    const result = await resend(userId, { deliveryId, correlationId: 'req-0123456789' });

    expect(result).toEqual({ ok: true, value: { userId, emailStatus: 'sent' } });
    expect(team.userOf(userId)?.invitationExpiresAt).toEqual(new Date('2026-12-17T08:00:00Z'));
    expect(deliveriesOf(userId)).toEqual([
      [userId, 'expired'],
      [deliveryId, 'sent'],
    ]);
    expect(team.mailer.sent).toHaveLength(2);
    expect(team.mailer.sent[1]?.text).toContain('17 de diciembre de 2026');
    expect(team.platform.store.activityEntries.at(-1)).toMatchObject({
      id: deliveryId,
      entityId,
      recordedBy: head.userId,
      action: 'platform:invitation:resent',
      subject: { type: 'user', id: userId },
      correlationId: 'req-0123456789',
    });
  });

  it('waits 60 seconds after an email that did not fail', async () => {
    const { team, invite, resend } = await setup();
    const userId = await invite();

    expect(await resend(userId)).toEqual({ ok: false, error: 'resend_too_soon' });
    team.clock.advanceMinutes(1);
    expect((await resend(userId)).ok).toBe(true);
    expect(await resend(userId)).toEqual({ ok: false, error: 'resend_too_soon' });
  });

  it('resends at once an email that failed', async () => {
    const { team, invite, resend } = await setup();
    team.mailer.control.failing = 'mail_unavailable';
    const userId = await invite();
    team.mailer.control.failing = null;

    expect(await resend(userId)).toEqual({ ok: true, value: { userId, emailStatus: 'sent' } });
  });

  it('answers a retried request with the same email, without sending it twice', async () => {
    const { team, invite, resend } = await setup();
    const userId = await invite();
    team.clock.advanceMinutes(1);
    const deliveryId = newId();
    await resend(userId, { deliveryId });

    const retried = await resend(userId, { deliveryId });

    expect(retried).toEqual({ ok: true, value: { userId, emailStatus: 'sent' } });
    expect(team.mailer.sent).toHaveLength(2);
  });

  it('does not seat a third head of control', async () => {
    const { team, invite, resend } = await setup();
    const expired = await invite('Jefe de Control', 'marta@itagui.gov.co');
    team.clock.advanceMinutes(days(8));
    await invite('Jefe de Control', 'juan@itagui.gov.co');

    expect(await resend(expired)).toEqual({ ok: false, error: 'admin_limit_reached' });
    expect(team.mailer.sent).toHaveLength(2);
  });

  it('forbids an actor without platform:user:invite', async () => {
    const { team, entityId, invite, resend } = await setup();
    const userId = await invite();
    const ana = await team.plantMember(entityId, 'Auditor', 'ana');

    expect(await resend(userId, { actor: ana })).toEqual({ ok: false, error: 'forbidden' });
  });

  it('refuses to resend a role with capabilities the actor does not have', async () => {
    const { team, entityId, invite, resend } = await setup();
    const userId = await invite('Jefe de Control');
    team.clock.advanceMinutes(1);
    const inviter = await team.plantCustomMember(entityId, 'invitador', [
      'platform:access',
      'platform:user:invite',
    ]);

    expect(await resend(userId, { actor: inviter })).toEqual({
      ok: false,
      error: 'cannot_grant_role',
    });
  });

  it('does not know an active member nor a person of another entity', async () => {
    const { team, head, resend } = await setup();
    const other = await team.plantTeamEntity('Envigado');
    const otherHead = await team.plantMember(other, 'Jefe de Control', 'otra');
    const foreign = newId();
    await inviteMember(team.deps, {
      actor: otherHead,
      userId: foreign,
      name: 'Pedro',
      email: 'pedro@envigado.gov.co',
      roleId: team.roleIdOf(other, 'Auditor'),
    });
    team.clock.advanceMinutes(1);

    expect(await resend(head.userId)).toEqual({ ok: false, error: 'not_found' });
    expect(await resend(foreign)).toEqual({ ok: false, error: 'not_found' });
  });
});

describe('resendHeadInvitation', () => {
  it('lets the operator resend the invitation of a head of control by email', async () => {
    const { team, entityId, invite } = await setup();
    const userId = await invite('Jefe de Control', 'marta@itagui.gov.co');
    team.clock.advanceMinutes(1);

    const result = await resendHeadInvitation(team.deps, {
      entityId,
      email: ' MARTA@itagui.gov.co ',
    });

    expect(result).toEqual({ ok: true, value: { userId, emailStatus: 'sent' } });
    expect(team.mailer.sent.map((email) => email.to)).toEqual([
      'marta@itagui.gov.co',
      'marta@itagui.gov.co',
    ]);
  });

  it('only resends a pending head of control of that entity', async () => {
    const { team, entityId, invite } = await setup();
    await invite('Auditor', 'luis@itagui.gov.co');
    team.clock.advanceMinutes(1);

    expect(
      await resendHeadInvitation(team.deps, { entityId, email: 'luis@itagui.gov.co' }),
    ).toEqual({ ok: false, error: 'not_found' });
    expect(
      await resendHeadInvitation(team.deps, { entityId: newId(), email: 'luis@itagui.gov.co' }),
    ).toEqual({ ok: false, error: 'not_found' });
  });
});
