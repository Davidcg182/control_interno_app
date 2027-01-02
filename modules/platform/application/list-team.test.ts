import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { disableUser } from './disable-user.ts';
import { inviteMember } from './invite-member.ts';
import { listActiveMembers } from './list-active-members.ts';
import { listTeam } from './list-team.ts';
import { createTeamFixture, days } from './testing/team-fixture.ts';

async function setup() {
  const team = createTeamFixture();
  const entityId = await team.plantTeamEntity('Itagüí');
  const head = await team.plantMember(entityId, 'Jefe de Control', 'jefe');
  const ana = await team.plantMember(entityId, 'Auditor', 'ana');
  const invitedId = newId();
  await inviteMember(team.deps, {
    actor: head,
    userId: invitedId,
    name: 'Luis',
    email: 'luis@itagui.gov.co',
    roleId: team.roleIdOf(entityId, 'Auxiliar'),
  });
  const other = await team.plantTeamEntity('Envigado');
  await team.plantMember(other, 'Auditor', 'otro');
  return { team, entityId, head, ana, invitedId };
}

describe('listTeam', () => {
  it('shows the members and invitations of the entity of the actor, with the assignable roles', async () => {
    const { team, entityId, head, ana, invitedId } = await setup();

    const result = await listTeam(team.deps, { actor: head });

    if (!result.ok) throw new Error(result.error);
    expect(result.value.members.map((m) => [m.userId, m.status, m.expired, m.manageable])).toEqual([
      [head.userId, 'active', false, true],
      [ana.userId, 'active', false, true],
      [invitedId, 'invited', false, true],
    ]);
    expect(result.value.members[1]).toMatchObject({
      displayName: 'ana',
      email: 'ana@itagui.gov.co',
      roleId: team.roleIdOf(entityId, 'Auditor'),
    });
    expect(result.value.roles.map((r) => [r.name, r.assignable])).toEqual([
      ['Jefe de Control', true],
      ['Auditor', true],
      ['Auxiliar', true],
    ]);
  });

  it('tells the email status of each invitation, and none for members or older invitations', async () => {
    const { team, entityId, head, ana, invitedId } = await setup();
    team.mailer.control.failing = 'mail_unavailable';
    const failedId = newId();
    await inviteMember(team.deps, {
      actor: head,
      userId: failedId,
      name: 'Marta',
      email: 'marta@itagui.gov.co',
      roleId: team.roleIdOf(entityId, 'Auxiliar'),
    });
    // An invitation from before emails existed has no delivery.
    team.platform.store.emailDeliveries = team.platform.store.emailDeliveries.filter(
      (d) => d.userId !== invitedId,
    );

    const result = await listTeam(team.deps, { actor: head });

    if (!result.ok) throw new Error(result.error);
    const statusOf = (userId: string) =>
      result.value.members.find((m) => m.userId === userId)?.emailStatus;
    expect([statusOf(head.userId), statusOf(ana.userId)]).toEqual([null, null]);
    expect(statusOf(failedId)).toBe('failed');
    expect(statusOf(invitedId)).toBeNull();
  });

  it('marks an invitation that expired', async () => {
    const { team, head, invitedId } = await setup();
    team.clock.advanceMinutes(days(7));

    const result = await listTeam(team.deps, { actor: head });

    expect(result.ok && result.value.members.find((m) => m.userId === invitedId)?.expired).toBe(
      true,
    );
  });

  it('marks what the actor cannot manage or assign', async () => {
    const { team, entityId, head } = await setup();
    const clerk = await team.plantCustomMember(entityId, 'clerk', [
      'audits:access',
      'audits:audit:read',
      'audits:checklist:update',
      'platform:user:read',
    ]);

    const result = await listTeam(team.deps, { actor: clerk });

    if (!result.ok) throw new Error(result.error);
    expect(result.value.members.find((m) => m.userId === head.userId)?.manageable).toBe(false);
    expect(result.value.roles.map((r) => [r.name, r.assignable])).toEqual([
      ['Jefe de Control', false],
      ['Auditor', false],
      ['clerk', true],
      ['Auxiliar', true],
    ]);
  });

  it('forbids without platform:user:read', async () => {
    const { team, ana } = await setup();

    expect(await listTeam(team.deps, { actor: ana })).toEqual({ ok: false, error: 'forbidden' });
  });
});

describe('listActiveMembers', () => {
  it('lists only the active users of the entity, with what their role grants', async () => {
    const { team, entityId, head, ana } = await setup();
    await disableUser(team.deps, ana);

    const members = await listActiveMembers(team.deps, { entityId });

    expect(members.map((m) => [m.userId, m.displayName])).toEqual([[head.userId, 'jefe']]);
    expect(members[0]?.capabilities).toContain('audits:audit:update');
  });
});
