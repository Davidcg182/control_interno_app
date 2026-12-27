import { err } from '@app/kernel/result';
import { describe, expect, it } from 'vitest';
import { operatorEntityId } from '../domain/operator.ts';
import { acceptInvitation } from './accept-invitation.ts';
import { inviteOperator } from './invite-operator.ts';
import { resolveActor } from './resolve-actor.ts';
import { operatorTemplate } from './testing/catalogs.ts';
import { testIssuer } from './testing/sessions.ts';
import { createTeamFixture, days } from './testing/team-fixture.ts';

function setup() {
  const team = createTeamFixture();
  const invite = (overrides: Partial<Parameters<typeof inviteOperator>[1]> = {}) =>
    inviteOperator(team.deps, { email: ' Olga@Plataforma.test ', name: 'Olga', ...overrides });
  return { team, invite, store: team.platform.store };
}

describe('inviteOperator', () => {
  it('creates the internal entity and invites into it, with the operator role alone', async () => {
    const { team, invite, store } = setup();

    const result = await invite();

    if (!result.ok) throw new Error(result.error);
    expect(result.value.emailStatus).toBe('sent');
    expect(store.entities.map((e) => [e.id, e.name])).toEqual([[operatorEntityId, 'Plataforma']]);
    expect(store.roles.map((r) => r.name)).toEqual(['Operador']);
    expect(team.userOf(result.value.userId)).toMatchObject({
      entityId: operatorEntityId,
      email: 'olga@plataforma.test',
      status: 'invited',
    });
    expect(team.mailer.sent.map((email) => email.to)).toEqual(['olga@plataforma.test']);
    expect(team.identity.activationsSent).toEqual(['olga@plataforma.test']);
    expect(team.actions()).toEqual([]);
  });

  it('lets the operator in at their first login, with the operator capabilities', async () => {
    const { team, invite } = setup();
    await invite();
    const identity = { issuer: testIssuer, subject: team.identity.store[0]?.subject ?? '' };

    await acceptInvitation(team.deps, { ...identity, emailVerified: true });

    const actor = await resolveActor(team.deps, identity);
    expect(actor.ok && [actor.value.entityId, actor.value.modules]).toEqual([
      operatorEntityId,
      ['operator', 'regulations'],
    ]);
    expect(actor.ok && actor.value.capabilities).toEqual([...operatorTemplate.capabilities].sort());
    expect(team.actions()).toEqual(['platform:user:joined']);
  });

  it('invites a second operator into the same entity', async () => {
    const { invite, store } = setup();
    await invite();

    expect((await invite({ email: 'pablo@plataforma.test', name: 'Pablo' })).ok).toBe(true);
    expect(store.entities).toHaveLength(1);
    expect(store.roles).toHaveLength(1);
    expect(store.users).toHaveLength(2);
  });

  it('renews and resends a pending invitation instead of another one, after 60 seconds', async () => {
    const { team, invite, store } = setup();
    const first = await invite();

    expect(await invite()).toEqual(err('resend_too_soon'));
    team.clock.advanceMinutes(days(8));
    const again = await invite();

    expect(again).toEqual(first);
    expect(store.users).toHaveLength(1);
    expect(store.users[0]?.invitationExpiresAt).toEqual(new Date('2026-12-17T08:00:00Z'));
    expect(team.mailer.sent).toHaveLength(2);
  });

  it('rejects the email of a person of another entity, and of an operator already in', async () => {
    const { team, invite } = setup();
    const entityId = await team.plantTeamEntity('Itagüí');
    await team.plantMember(entityId, 'Jefe de Control', 'jefe');
    await team.plantOperator();

    for (const email of ['jefe@itagui.gov.co', 'operador@plataforma.test']) {
      expect(await invite({ email })).toMatchObject({
        ok: false,
        error: 'email_already_registered',
      });
    }
  });

  it.each([
    ['name', { name: ' ' }, 'empty_display_name'],
    ['email', { email: 'olga' }, 'invalid_email'],
  ])('rejects an invalid %s and creates nothing', async (_field, input, error) => {
    const { invite, store } = setup();

    expect(await invite(input)).toEqual(err(error));
    expect(store.entities).toEqual([]);
  });
});
