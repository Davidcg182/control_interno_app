import { newId } from '@app/kernel/id';
import { err, ok } from '@app/kernel/result';
import { describe, expect, it } from 'vitest';
import { operatorEntityId } from '../domain/operator.ts';
import { inviteHead } from './invite-head.ts';
import { inviteMember } from './invite-member.ts';
import { revokeHeadInvitation } from './revoke-head-invitation.ts';
import { setEntityStatus } from './set-entity-status.ts';
import { createTeamFixture } from './testing/team-fixture.ts';

async function setup() {
  const team = createTeamFixture();
  const operator = await team.plantOperator();
  const entityId = await team.plantTeamEntity('Itagüí');
  const head = await team.plantMember(entityId, 'Jefe de Control', 'jefe');
  const invitedId = newId();
  const invited = await inviteHead(team.deps, {
    actor: operator,
    entityId,
    userId: invitedId,
    email: 'marta@itagui.gov.co',
    name: 'Marta',
  });
  if (!invited.ok) throw new Error(invited.error);
  const revoke = (overrides: Partial<Parameters<typeof revokeHeadInvitation>[1]> = {}) =>
    revokeHeadInvitation(team.deps, { actor: operator, entityId, userId: invitedId, ...overrides });
  return { team, operator, entityId, head, invitedId, revoke };
}

describe('revokeHeadInvitation', () => {
  it('removes the pending invitation, frees its email, removes its account and records it', async () => {
    const { team, operator, invitedId, revoke } = await setup();

    expect(await revoke({ correlationId: 'req-0123456789' })).toEqual(ok({ account: 'synced' }));

    expect(team.userOf(invitedId)).toBeUndefined();
    expect(team.identity.store).toEqual([]);
    expect(await team.platform.invitations.registeredSince('marta@itagui.gov.co')).toBeNull();
    expect(team.platform.store.activityEntries.at(-1)).toMatchObject({
      entityId: operatorEntityId,
      recordedBy: operator.userId,
      action: 'operator:invitation:revoked',
      subject: { type: 'user', id: invitedId },
      correlationId: 'req-0123456789',
    });
  });

  it('does not reach an active head nor an invited auditor', async () => {
    const { team, entityId, head, revoke } = await setup();
    const auditorId = newId();
    await inviteMember(team.deps, {
      actor: head,
      userId: auditorId,
      name: 'Luis',
      email: 'luis@itagui.gov.co',
      roleId: team.roleIdOf(entityId, 'Auditor'),
    });

    expect(await revoke({ userId: head.userId })).toEqual(err('not_found'));
    expect(await revoke({ userId: auditorId })).toEqual(err('not_found'));
    expect(team.userOf(auditorId)?.status).toBe('invited');
  });

  it('does not find in one entity the invitation of another', async () => {
    const { team, invitedId, revoke } = await setup();
    const other = await team.plantTeamEntity('Envigado');

    expect(await revoke({ entityId: other })).toEqual(err('not_found'));
    expect(team.userOf(invitedId)?.status).toBe('invited');
  });

  it.each([
    ['does not exist', newId()],
    ['is the internal one', operatorEntityId],
  ])('does not know an entity that %s', async (_case, entityId) => {
    const { revoke } = await setup();

    expect(await revoke({ entityId })).toEqual(err('unknown_entity'));
  });

  it('forbids a head of control', async () => {
    const { head, revoke } = await setup();

    expect(await revoke({ actor: head })).toEqual(err('forbidden'));
  });

  it('still revokes in a deactivated entity, and frees the email (CA4)', async () => {
    const { team, operator, entityId, invitedId, revoke } = await setup();
    await setEntityStatus(team.deps, { actor: operator, entityId, status: 'deactivated' });

    expect(await revoke()).toEqual(ok({ account: 'synced' }));

    expect(team.userOf(invitedId)).toBeUndefined();
    expect(await team.platform.invitations.registeredSince('marta@itagui.gov.co')).toBeNull();
  });

  it('revokes all the same when the provider is down, and says so', async () => {
    const { team, invitedId, revoke } = await setup();
    team.identity.breakDown();

    expect(await revoke()).toEqual(ok({ account: 'failed' }));
    expect(team.userOf(invitedId)).toBeUndefined();
  });
});
