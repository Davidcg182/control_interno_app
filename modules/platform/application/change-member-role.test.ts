import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { changeMemberRole } from './change-member-role.ts';
import { inviteMember } from './invite-member.ts';
import { resolveActor } from './resolve-actor.ts';
import { testIssuer } from './testing/sessions.ts';
import { createTeamFixture } from './testing/team-fixture.ts';

async function setup() {
  const team = createTeamFixture();
  const entityId = await team.plantTeamEntity('Itagüí');
  const head = await team.plantMember(entityId, 'Jefe de Control', 'jefe');
  const ana = await team.plantMember(entityId, 'Auditor', 'ana');
  const change = (userId: string, role: string, actor = head) =>
    changeMemberRole(team.deps, { actor, userId, roleId: team.roleIdOf(entityId, role) });
  const roleOf = (userId: string) =>
    team.platform.store.assignments.find((a) => a.userId === userId)?.roleId;
  return { team, entityId, head, ana, change, roleOf };
}

describe('changeMemberRole', () => {
  it('applies the new role from the next request and records it', async () => {
    const { team, entityId, head, ana, change, roleOf } = await setup();

    expect(await change(ana.userId, 'Auxiliar')).toEqual({ ok: true, value: undefined });

    expect(roleOf(ana.userId)).toBe(team.roleIdOf(entityId, 'Auxiliar'));
    const actor = await resolveActor(team.deps, { issuer: testIssuer, subject: 'ana' });
    expect(actor.ok && actor.value.capabilities).toEqual([
      'audits:access',
      'audits:audit:read',
      'audits:checklist:update',
    ]);
    expect(team.platform.store.activityEntries).toMatchObject([
      {
        recordedBy: head.userId,
        action: 'platform:user:role_changed',
        subject: { type: 'user', id: ana.userId },
      },
    ]);
  });

  it('changes and records nothing when the member already has the role', async () => {
    const { team, ana, change } = await setup();

    expect((await change(ana.userId, 'Auditor')).ok).toBe(true);
    expect(team.actions()).toEqual([]);
  });

  it('keeps one active head of control', async () => {
    const { head, change, roleOf, entityId, team } = await setup();

    expect(await change(head.userId, 'Auditor')).toEqual({
      ok: false,
      error: 'last_admin_required',
    });
    expect(roleOf(head.userId)).toBe(team.roleIdOf(entityId, 'Jefe de Control'));
  });

  it('never leaves a third head of control', async () => {
    const { team, entityId, ana, change } = await setup();
    await team.plantMember(entityId, 'Jefe de Control', 'jefa');

    expect(await change(ana.userId, 'Jefe de Control')).toEqual({
      ok: false,
      error: 'admin_limit_reached',
    });
  });

  it('forbids an actor without platform:role:assign', async () => {
    const { ana, change, head } = await setup();

    expect(await change(head.userId, 'Auxiliar', ana)).toEqual({ ok: false, error: 'forbidden' });
  });

  it.each([
    ['the new role', 'ana', 'Jefe de Control'],
    ['the current role of the member', 'jefe', 'Auxiliar'],
  ])('refuses when %s holds capabilities the actor lacks', async (_case, who, role) => {
    const { team, entityId, head, ana, change } = await setup();
    const clerk = await team.plantCustomMember(entityId, 'clerk', [
      'audits:access',
      'audits:audit:read',
      'audits:audit:create',
      'audits:audit:update',
      'audits:participant:assign',
      'platform:role:assign',
    ]);

    expect(await change(who === 'ana' ? ana.userId : head.userId, role, clerk)).toEqual({
      ok: false,
      error: 'cannot_grant_role',
    });
  });

  it('does not know a role of another entity', async () => {
    const { team, head, ana } = await setup();
    const other = await team.plantTeamEntity('Envigado');

    expect(
      await changeMemberRole(team.deps, {
        actor: head,
        userId: ana.userId,
        roleId: team.roleIdOf(other, 'Auditor'),
      }),
    ).toEqual({ ok: false, error: 'unknown_role' });
  });

  it('answers not_found to a member of another entity, a missing one and an invitation', async () => {
    const { team, entityId, head, change } = await setup();
    const other = await team.plantTeamEntity('Envigado');
    const stranger = await team.plantMember(other, 'Auditor', 'otro');
    const invitedId = newId();
    await inviteMember(team.deps, {
      actor: head,
      userId: invitedId,
      name: 'Luis',
      email: 'luis@itagui.gov.co',
      roleId: team.roleIdOf(entityId, 'Auditor'),
    });

    for (const userId of [stranger.userId, newId(), invitedId]) {
      expect(await change(userId, 'Auxiliar')).toEqual({ ok: false, error: 'not_found' });
    }
  });
});
