import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { inviteHead } from './invite-head.ts';
import { inviteTenant } from './invite-tenant.ts';
import { createTeamFixture, days } from './testing/team-fixture.ts';

const head = { email: ' Marta@Itagui.gov.co ', name: 'Marta Ruiz' };

describe('inviteTenant', () => {
  it('creates the entity, its three roles and the invitation of its first head of control', async () => {
    const team = createTeamFixture();

    const result = await inviteTenant(team.deps, { entityName: 'Itagüí', ...head });

    if (!result.ok) throw new Error(result.error);
    const { entityId, userId } = result.value;
    const { store } = team.platform;
    expect(store.entities.map((e) => [e.id, e.name])).toEqual([[entityId, 'Itagüí']]);
    expect(store.roles.map((r) => r.name)).toEqual(['Jefe de Control', 'Auditor', 'Auxiliar']);
    expect(store.users.map((u) => [u.id, u.entityId, u.email, u.status])).toEqual([
      [userId, entityId, 'marta@itagui.gov.co', 'invited'],
    ]);
    expect(store.assignments).toEqual([
      { entityId, userId, roleId: team.roleIdOf(entityId, 'Jefe de Control') },
    ]);
    expect(team.actions()).toEqual([]);
  });

  it('does not create another entity when repeated with the same email', async () => {
    const team = createTeamFixture();
    await inviteTenant(team.deps, { entityName: 'Itagüí', ...head });

    const repeated = await inviteTenant(team.deps, { entityName: 'Itagüí', ...head });

    expect(repeated).toEqual({
      ok: false,
      error: 'email_already_registered',
      registeredSince: team.clock.now(),
    });
    expect(team.platform.store.entities).toHaveLength(1);
  });

  it('accepts two entities with the same name, as homonymous municipalities are', async () => {
    const team = createTeamFixture();
    await inviteTenant(team.deps, { entityName: 'Barbosa', ...head });

    const other = await inviteTenant(team.deps, {
      entityName: 'Barbosa',
      email: 'jefe@barbosa-santander.gov.co',
      name: 'Juan',
    });

    expect(other.ok).toBe(true);
    expect(team.platform.store.entities).toHaveLength(2);
  });

  it('frees the email of an invitation that expired', async () => {
    const team = createTeamFixture();
    await inviteTenant(team.deps, { entityName: 'Itagüí', ...head });
    team.clock.advanceMinutes(days(7));

    expect((await inviteTenant(team.deps, { entityName: 'Envigado', ...head })).ok).toBe(true);
    expect(team.platform.store.users).toHaveLength(1);
  });

  it.each([
    ['entity name', { entityName: ' ', ...head }, 'empty_name'],
    ['head name', { entityName: 'Itagüí', ...head, name: ' ' }, 'empty_display_name'],
    ['email', { entityName: 'Itagüí', ...head, email: 'marta' }, 'invalid_email'],
  ])('rejects an invalid %s and creates nothing', async (_field, input, error) => {
    const team = createTeamFixture();

    expect(await inviteTenant(team.deps, input)).toEqual({ ok: false, error });
    expect(team.platform.store.entities).toEqual([]);
  });
});

describe('inviteHead', () => {
  const setup = async () => {
    const team = createTeamFixture();
    const entityId = await team.plantTeamEntity('Itagüí');
    await team.plantMember(entityId, 'Jefe de Control', 'jefe');
    return { team, entityId };
  };

  it('invites another head of control into an existing entity', async () => {
    const { team, entityId } = await setup();

    const result = await inviteHead(team.deps, { entityId, ...head });

    if (!result.ok) throw new Error(result.error);
    expect(team.userOf(result.value.userId)?.status).toBe('invited');
    expect(team.platform.store.assignments).toContainEqual({
      entityId,
      userId: result.value.userId,
      roleId: team.roleIdOf(entityId, 'Jefe de Control'),
    });
  });

  it('respects the maximum of two', async () => {
    const { team, entityId } = await setup();
    await inviteHead(team.deps, { entityId, ...head });

    expect(await inviteHead(team.deps, { entityId, email: 'c@itagui.gov.co', name: 'C' })).toEqual({
      ok: false,
      error: 'admin_limit_reached',
    });
  });

  it('does not repeat an email', async () => {
    const { team, entityId } = await setup();

    expect(
      await inviteHead(team.deps, { entityId, email: 'jefe@itagui.gov.co', name: 'Otro' }),
    ).toEqual({
      ok: false,
      error: 'email_already_registered',
      registeredSince: team.clock.now(),
    });
  });

  it('does not invite into an entity that does not exist', async () => {
    const { team } = await setup();

    expect(await inviteHead(team.deps, { entityId: newId(), ...head })).toEqual({
      ok: false,
      error: 'unknown_entity',
    });
  });
});

describe('operator invitations email the head of control', () => {
  it('emails the first head of a new entity', async () => {
    const team = createTeamFixture();

    const result = await inviteTenant(team.deps, { entityName: 'Itagüí', ...head });

    if (!result.ok) throw new Error(result.error);
    expect(result.value.emailStatus).toBe('sent');
    expect(team.mailer.sent.map((email) => email.to)).toEqual(['marta@itagui.gov.co']);
    expect(team.mailer.sent[0]?.text).toContain('Jefe de Control');
    expect(team.mailer.sent[0]?.text).not.toContain('Marta');
  });

  it('emails another head of an existing entity, and reports a failed send', async () => {
    const team = createTeamFixture();
    const entityId = await team.plantTeamEntity('Itagüí');
    team.mailer.control.failing = 'mail_rejected';

    const result = await inviteHead(team.deps, { entityId, ...head });

    if (!result.ok) throw new Error(result.error);
    expect(result.value.emailStatus).toBe('failed');
    expect(team.userOf(result.value.userId)?.status).toBe('invited');
  });
});
