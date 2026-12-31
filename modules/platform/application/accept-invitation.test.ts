import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { acceptInvitation } from './accept-invitation.ts';
import { inviteMember } from './invite-member.ts';
import { resolveActor } from './resolve-actor.ts';
import { testIssuer } from './testing/sessions.ts';
import { createTeamFixture, days } from './testing/team-fixture.ts';

async function setup() {
  const team = createTeamFixture();
  const entityId = await team.plantTeamEntity('Itagüí');
  const head = await team.plantMember(entityId, 'Jefe de Control', 'jefe');
  const userId = newId();
  const invited = await inviteMember(team.deps, {
    actor: head,
    userId,
    name: 'Luis Pérez',
    email: 'luis@itagui.gov.co',
    roleId: team.roleIdOf(entityId, 'Auditor'),
  });
  if (!invited.ok) throw new Error(invited.error);
  const subject = team.subjectOf(userId) ?? '';
  const accept = (overrides: Partial<Parameters<typeof acceptInvitation>[1]> = {}) =>
    acceptInvitation(team.deps, {
      issuer: testIssuer,
      subject,
      emailVerified: true,
      ...overrides,
    });
  return { team, entityId, userId, subject, accept };
}

describe('acceptInvitation', () => {
  it('activates the invited user with its role and records that they joined', async () => {
    const { team, entityId, userId, subject, accept } = await setup();

    const result = await accept({ correlationId: 'req-12345678' });

    expect(result).toEqual({ ok: true, value: { userId, entityId } });
    const user = team.userOf(userId);
    expect(user && [user.status, user.invitationExpiresAt]).toEqual(['active', null]);
    const actor = await resolveActor(team.deps, { issuer: testIssuer, subject });
    expect(actor.ok && actor.value.userId).toBe(userId);
    expect(actor.ok && actor.value.capabilities).toContain('audits:audit:update');
    expect(team.platform.store.activityEntries.at(-1)).toMatchObject({
      entityId,
      recordedBy: userId,
      action: 'platform:user:joined',
      subject: { type: 'user', id: userId },
      correlationId: 'req-12345678',
    });
  });

  it.each([
    ['the email is not verified', { emailVerified: false }, 'email_not_verified'],
    ['the account is not the invited one', { subject: 'sub-impostor' }, 'no_invitation'],
    ['another provider vouches for it', { issuer: 'https://otro.test' }, 'no_invitation'],
    ['the account is of an active user', { subject: 'jefe' }, 'no_invitation'],
  ])('lets nobody in and changes nothing when %s', async (_case, input, error) => {
    const { team, userId, accept } = await setup();
    const identities = team.platform.store.identities.length;
    const actions = team.actions();

    expect(await accept(input)).toEqual({ ok: false, error });

    expect(team.userOf(userId)?.status).toBe('invited');
    expect(team.platform.store.identities).toHaveLength(identities);
    expect(team.actions()).toEqual(actions);
  });

  it('refuses an invitation on the seventh day', async () => {
    const { team, userId, accept } = await setup();
    team.clock.advanceMinutes(days(7));

    expect(await accept()).toEqual({ ok: false, error: 'no_invitation' });
    expect(team.userOf(userId)?.status).toBe('invited');
  });

  it('accepts an invitation only once', async () => {
    const { accept } = await setup();
    await accept();

    expect(await accept()).toEqual({ ok: false, error: 'no_invitation' });
  });
});
