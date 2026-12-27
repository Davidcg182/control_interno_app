import { newId } from '@app/kernel/id';
import { err } from '@app/kernel/result';
import { describe, expect, it } from 'vitest';
import { operatorEntityId } from '../domain/operator.ts';
import { inviteTenant } from './invite-tenant.ts';
import { createTeamFixture, days } from './testing/team-fixture.ts';

async function setup() {
  const team = createTeamFixture();
  const operator = await team.plantOperator();
  const invite = (overrides: Partial<Parameters<typeof inviteTenant>[1]> = {}) =>
    inviteTenant(team.deps, {
      actor: operator,
      entityId: newId(),
      entityName: 'Itagüí',
      email: ' Marta@Itagui.gov.co ',
      name: 'Marta Ruiz',
      ...overrides,
    });
  const { store } = team.platform;
  const tenants = () => store.entities.filter((e) => e.id !== operatorEntityId);
  return { team, operator, invite, store, tenants };
}

describe('inviteTenant', () => {
  it('creates the entity, its three roles and the invitation of its first head of control', async () => {
    const { team, invite, store, tenants } = await setup();
    const entityId = newId();

    const result = await invite({ entityId });

    expect(result).toEqual({
      ok: true,
      value: { entityId, userId: entityId, emailStatus: 'sent' },
    });
    expect(tenants().map((e) => [e.id, e.name])).toEqual([[entityId, 'Itagüí']]);
    expect(store.roles.filter((r) => r.entityId === entityId).map((r) => r.name)).toEqual([
      'Jefe de Control',
      'Auditor',
      'Auxiliar',
    ]);
    const invitee = team.userOf(entityId);
    expect([invitee?.entityId, invitee?.email, invitee?.status]).toEqual([
      entityId,
      'marta@itagui.gov.co',
      'invited',
    ]);
    expect(store.assignments).toContainEqual({
      entityId,
      userId: entityId,
      roleId: team.roleIdOf(entityId, 'Jefe de Control'),
    });
  });

  it('emails the head without repeating what the operator typed about them', async () => {
    const { team, invite } = await setup();

    await invite();

    expect(team.mailer.sent.map((email) => email.to)).toEqual(['marta@itagui.gov.co']);
    expect(team.mailer.sent[0]?.text).toContain('Jefe de Control');
    expect(team.mailer.sent[0]?.text).not.toContain('Marta');
    expect(team.identity.activationsSent).toEqual(['marta@itagui.gov.co']);
  });

  it('leaves the entry in the log of the internal entity', async () => {
    const { operator, invite, store } = await setup();
    const entityId = newId();

    await invite({ entityId, correlationId: 'req-0123456789' });

    expect(store.activityEntries).toMatchObject([
      {
        id: entityId,
        entityId: operatorEntityId,
        recordedBy: operator.userId,
        origin: 'user',
        action: 'operator:entity:invited',
        subject: { type: 'entity', id: entityId },
        correlationId: 'req-0123456789',
      },
    ]);
  });

  it('repeats a request without another entity, email or entry', async () => {
    const { team, invite, store, tenants } = await setup();
    const entityId = newId();
    const first = await invite({ entityId });

    const retried = await invite({ entityId });

    expect(retried).toEqual(first);
    expect(tenants()).toHaveLength(1);
    expect(team.mailer.sent).toHaveLength(1);
    expect(store.activityEntries).toHaveLength(1);
  });

  it('completes what a request that provisioned at the same time left out', async () => {
    const { team, operator, invite, store } = await setup();
    const entityId = newId();
    await invite({ entityId });
    const blind = {
      ...team.deps,
      entities: { ...team.deps.entities, exists: () => Promise.resolve(false) },
      invitations: { ...team.deps.invitations, registeredSince: () => Promise.resolve(null) },
    };

    const raced = await inviteTenant(blind, {
      actor: operator,
      entityId,
      entityName: 'Itagüí',
      email: 'marta@itagui.gov.co',
      name: 'Marta Ruiz',
    });

    expect(raced).toMatchObject({ ok: true, value: { entityId, emailStatus: 'sent' } });
    expect(store.activityEntries).toHaveLength(1);
  });

  it('keeps the entity and its invitation when the email fails', async () => {
    const { team, invite, tenants } = await setup();
    team.mailer.control.failing = 'mail_rejected';

    expect(await invite()).toMatchObject({ ok: true, value: { emailStatus: 'failed' } });
    expect(tenants()).toHaveLength(1);
  });

  it('keeps the entity and its invitation when the identity provider is down', async () => {
    const { team, invite, tenants } = await setup();
    team.identity.breakDown();

    expect(await invite()).toMatchObject({ ok: true, value: { emailStatus: 'failed' } });
    expect(tenants()).toHaveLength(1);
  });

  it('does not create an entity for an email that is already registered', async () => {
    const { team, invite, tenants } = await setup();
    await invite();

    expect(await invite()).toEqual({
      ok: false,
      error: 'email_already_registered',
      registeredSince: team.clock.now(),
    });
    expect(tenants()).toHaveLength(1);
  });

  it('accepts two entities with the same name, as homonymous municipalities are', async () => {
    const { invite, tenants } = await setup();
    await invite({ entityName: 'Barbosa' });

    const other = await invite({ entityName: 'Barbosa', email: 'jefe@barbosa.gov.co' });

    expect(other.ok).toBe(true);
    expect(tenants()).toHaveLength(2);
  });

  it('frees the email of an invitation that expired', async () => {
    const { team, invite, store } = await setup();
    await invite();
    team.clock.advanceMinutes(days(7));

    expect((await invite({ entityName: 'Envigado' })).ok).toBe(true);
    expect(store.users.filter((u) => u.status === 'invited')).toHaveLength(1);
  });

  it.each([
    ['entity name', { entityName: ' ' }, 'empty_name'],
    ['head name', { name: ' ' }, 'empty_display_name'],
    ['email', { email: 'marta' }, 'invalid_email'],
  ])('rejects an invalid %s and creates nothing', async (_field, input, error) => {
    const { invite, tenants } = await setup();

    expect(await invite(input)).toEqual(err(error));
    expect(tenants()).toEqual([]);
  });

  it('forbids a head of control', async () => {
    const { team, invite, tenants } = await setup();
    const entityId = await team.plantTeamEntity('Envigado');
    const head = await team.plantMember(entityId, 'Jefe de Control', 'jefe');

    expect(await invite({ actor: head })).toEqual(err('forbidden'));
    expect(tenants()).toHaveLength(1);
  });
});
