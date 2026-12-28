import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { operatorEntityId } from '../domain/operator.ts';
import { inviteMember } from './invite-member.ts';
import { resendHeadInvitation, resendInvitation } from './resend-invitation.ts';
import { setEntityStatus } from './set-entity-status.ts';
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

  it('completes the account that a down provider left out, without a second one', async () => {
    const { team, invite, resend } = await setup();
    team.identity.breakDown();
    const userId = await invite();
    team.identity.control.failing = [];

    expect(await resend(userId)).toEqual({ ok: true, value: { userId, emailStatus: 'sent' } });

    expect(team.identity.store).toHaveLength(1);
    expect(team.subjectOf(userId)).toBe(team.identity.store[0]?.subject);
    expect(team.mailer.sent).toHaveLength(1);
  });

  it('keeps the account of who set a password but let the invitation expire', async () => {
    const { team, invite, resend } = await setup();
    const userId = await invite();
    const subject = team.subjectOf(userId) ?? '';
    team.identity.activate(subject);
    team.clock.advanceMinutes(days(8));

    expect((await resend(userId)).ok).toBe(true);

    expect(team.subjectOf(userId)).toBe(subject);
    expect(team.mailer.sent[1]?.text).toContain('con tu contraseña de siempre');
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
  const setupHead = async () => {
    const base = await setup();
    const operator = await base.team.plantOperator();
    const resendHead = (
      userId: string,
      overrides: Partial<Parameters<typeof resendHeadInvitation>[1]> = {},
    ) =>
      resendHeadInvitation(base.team.deps, {
        actor: operator,
        entityId: base.entityId,
        userId,
        deliveryId: newId(),
        ...overrides,
      });
    return { ...base, operator, resendHead };
  };

  it('renews the invitation, emails it again and records it in the internal entity', async () => {
    const { team, operator, invite, resendHead, deliveriesOf } = await setupHead();
    const userId = await invite('Jefe de Control', 'marta@itagui.gov.co');
    team.clock.advanceMinutes(1);
    const deliveryId = newId();

    const result = await resendHead(userId, { deliveryId, correlationId: 'req-0123456789' });

    expect(result).toEqual({ ok: true, value: { userId, emailStatus: 'sent' } });
    expect(deliveriesOf(userId)).toEqual([
      [userId, 'expired'],
      [deliveryId, 'sent'],
    ]);
    expect(team.platform.store.activityEntries.at(-1)).toMatchObject({
      id: deliveryId,
      entityId: operatorEntityId,
      recordedBy: operator.userId,
      action: 'operator:invitation:resent',
      subject: { type: 'user', id: userId },
      correlationId: 'req-0123456789',
    });
  });

  it('repeats a request without a second email, and waits 60 seconds for another one', async () => {
    const { team, invite, resendHead } = await setupHead();
    const userId = await invite('Jefe de Control', 'marta@itagui.gov.co');
    expect(await resendHead(userId)).toEqual({ ok: false, error: 'resend_too_soon' });
    team.clock.advanceMinutes(1);
    const deliveryId = newId();
    const first = await resendHead(userId, { deliveryId });

    expect(await resendHead(userId, { deliveryId })).toEqual(first);
    expect(team.mailer.sent).toHaveLength(2);
  });

  it('only reaches a pending head of control', async () => {
    const { team, head, invite, resendHead } = await setupHead();
    const auditorId = await invite('Auditor', 'luis@itagui.gov.co');
    team.clock.advanceMinutes(1);

    expect(await resendHead(auditorId)).toEqual({ ok: false, error: 'not_found' });
    expect(await resendHead(head.userId)).toEqual({ ok: false, error: 'not_found' });
    expect(team.mailer.sent).toHaveLength(1);
  });

  it.each([
    ['does not exist', newId()],
    ['is the internal one', operatorEntityId],
  ])('does not know an entity that %s', async (_case, entityId) => {
    const { invite, resendHead } = await setupHead();
    const userId = await invite('Jefe de Control', 'marta@itagui.gov.co');

    expect(await resendHead(userId, { entityId })).toEqual({ ok: false, error: 'unknown_entity' });
  });

  it('sends nothing to a deactivated entity, and leaves the account disabled (CA4)', async () => {
    const { team, operator, entityId, invite, resendHead, deliveriesOf } = await setupHead();
    const userId = await invite('Jefe de Control', 'marta@itagui.gov.co');
    await setEntityStatus(team.deps, { actor: operator, entityId, status: 'deactivated' });
    team.clock.advanceMinutes(1);

    expect(await resendHead(userId)).toEqual({ ok: false, error: 'entity_deactivated' });

    expect(deliveriesOf(userId)).toEqual([[userId, 'sent']]);
    expect(team.identity.store.map((account) => account.enabled)).toEqual([false]);
  });

  it('forbids a head of control', async () => {
    const { head, invite, resendHead } = await setupHead();
    const userId = await invite('Jefe de Control', 'marta@itagui.gov.co');

    expect(await resendHead(userId, { actor: head })).toEqual({ ok: false, error: 'forbidden' });
  });
});
