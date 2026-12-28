import { newId } from '@app/kernel/id';
import { err } from '@app/kernel/result';
import { describe, expect, it } from 'vitest';
import { operatorEntityId } from '../domain/operator.ts';
import { inviteHead } from './invite-head.ts';
import { setEntityStatus } from './set-entity-status.ts';
import { createTeamFixture } from './testing/team-fixture.ts';

async function setup() {
  const team = createTeamFixture();
  const operator = await team.plantOperator();
  const entityId = await team.plantTeamEntity('Itagüí');
  const head = await team.plantMember(entityId, 'Jefe de Control', 'jefe');
  const invite = (overrides: Partial<Parameters<typeof inviteHead>[1]> = {}) =>
    inviteHead(team.deps, {
      actor: operator,
      entityId,
      userId: newId(),
      email: ' Marta@Itagui.gov.co ',
      name: 'Marta Ruiz',
      ...overrides,
    });
  return { team, operator, entityId, head, invite };
}

describe('inviteHead', () => {
  it('invites another head of control, emails them and records it in the internal entity', async () => {
    const { team, operator, entityId, invite } = await setup();
    const userId = newId();

    const result = await invite({ userId, correlationId: 'req-0123456789' });

    expect(result).toEqual({ ok: true, value: { entityId, userId, emailStatus: 'sent' } });
    expect(team.userOf(userId)).toMatchObject({ entityId, status: 'invited' });
    expect(team.platform.store.assignments).toContainEqual({
      entityId,
      userId,
      roleId: team.roleIdOf(entityId, 'Jefe de Control'),
    });
    expect(team.mailer.sent.map((email) => email.to)).toEqual(['marta@itagui.gov.co']);
    expect(team.identity.activationsSent).toEqual(['marta@itagui.gov.co']);
    expect(team.subjectOf(userId)).toBe(team.identity.store[0]?.subject);
    expect(team.platform.store.activityEntries).toMatchObject([
      {
        id: userId,
        entityId: operatorEntityId,
        recordedBy: operator.userId,
        action: 'operator:head:invited',
        subject: { type: 'user', id: userId },
        correlationId: 'req-0123456789',
      },
    ]);
  });

  it('repeats a request without another invitation, email or entry', async () => {
    const { team, invite } = await setup();
    const userId = newId();
    const first = await invite({ userId });

    expect(await invite({ userId })).toEqual(first);
    expect(team.mailer.sent).toHaveLength(1);
    expect(team.actions()).toEqual(['operator:head:invited']);
  });

  it('reports a failed email and keeps the invitation', async () => {
    const { team, invite } = await setup();
    team.mailer.control.failing = 'mail_rejected';
    const userId = newId();

    expect(await invite({ userId })).toMatchObject({ ok: true, value: { emailStatus: 'failed' } });
    expect(team.userOf(userId)?.status).toBe('invited');
  });

  it('respects the maximum of two', async () => {
    const { invite } = await setup();
    await invite();

    expect(await invite({ email: 'c@itagui.gov.co' })).toEqual(err('admin_limit_reached'));
  });

  it('does not repeat an email', async () => {
    const { team, invite } = await setup();

    expect(await invite({ email: 'jefe@itagui.gov.co' })).toEqual({
      ok: false,
      error: 'email_already_registered',
      registeredSince: team.clock.now(),
    });
  });

  it.each([
    ['does not exist', newId()],
    ['is the internal one', operatorEntityId],
  ])('does not know an entity that %s', async (_case, entityId) => {
    const { team, invite } = await setup();

    expect(await invite({ entityId })).toEqual(err('unknown_entity'));
    expect(team.mailer.sent).toEqual([]);
  });

  it('invites nobody into a deactivated entity: no email and no account (CA4)', async () => {
    const { team, operator, entityId, invite } = await setup();
    await setEntityStatus(team.deps, { actor: operator, entityId, status: 'deactivated' });

    expect(await invite()).toEqual(err('entity_deactivated'));

    expect(team.mailer.sent).toEqual([]);
    expect(team.identity.store).toEqual([]);
  });

  it('forbids a head of control, even in their own entity', async () => {
    const { head, invite } = await setup();

    expect(await invite({ actor: head })).toEqual(err('forbidden'));
  });
});
