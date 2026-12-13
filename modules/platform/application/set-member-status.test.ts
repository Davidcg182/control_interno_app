import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { resolveActor } from './resolve-actor.ts';
import { setMemberStatus } from './set-member-status.ts';
import { testIssuer } from './testing/sessions.ts';
import { createTeamFixture } from './testing/team-fixture.ts';

async function setup() {
  const team = createTeamFixture();
  const entityId = await team.plantTeamEntity('Itagüí');
  const head = await team.plantMember(entityId, 'Jefe de Control', 'jefe');
  const ana = await team.plantMember(entityId, 'Auditor', 'ana');
  const set = (userId: string, status: 'active' | 'disabled', actor = head) =>
    setMemberStatus(team.deps, { actor, userId, status });
  const resolveAna = () => resolveActor(team.deps, { issuer: testIssuer, subject: 'ana' });
  return { team, entityId, head, ana, set, resolveAna };
}

describe('setMemberStatus', () => {
  it('takes access away from a disabled user and gives it back when enabled', async () => {
    const { team, ana, set, resolveAna } = await setup();

    expect((await set(ana.userId, 'disabled')).ok).toBe(true);
    expect(await resolveAna()).toEqual({ ok: false, error: 'unknown_identity' });
    expect((await set(ana.userId, 'active')).ok).toBe(true);

    expect((await resolveAna()).ok).toBe(true);
    expect(team.actions()).toEqual(['platform:user:disabled', 'platform:user:enabled']);
  });

  it('records nothing when the status does not change', async () => {
    const { team, ana, set } = await setup();

    expect((await set(ana.userId, 'active')).ok).toBe(true);
    expect(team.actions()).toEqual([]);
  });

  it('keeps one active head of control', async () => {
    const { team, head, set } = await setup();

    expect(await set(head.userId, 'disabled')).toEqual({
      ok: false,
      error: 'last_admin_required',
    });
    expect(team.userOf(head.userId)?.status).toBe('active');
  });

  it('does not enable a third head of control', async () => {
    const { team, entityId, set } = await setup();
    const second = await team.plantMember(entityId, 'Jefe de Control', 'jefa');
    await set(second.userId, 'disabled');
    await team.plantMember(entityId, 'Jefe de Control', 'relevo');

    expect(await set(second.userId, 'active')).toEqual({
      ok: false,
      error: 'admin_limit_reached',
    });
  });

  it('forbids without platform:user:disable and refuses over a higher role', async () => {
    const { team, entityId, head, ana, set } = await setup();
    const clerk = await team.plantCustomMember(entityId, 'clerk', [
      'audits:access',
      'platform:user:disable',
    ]);

    expect(await set(head.userId, 'disabled', ana)).toEqual({ ok: false, error: 'forbidden' });
    expect(await set(ana.userId, 'disabled', clerk)).toEqual({
      ok: false,
      error: 'cannot_grant_role',
    });
  });

  it('answers not_found to a member of another entity or a missing one', async () => {
    const { team, set } = await setup();
    const other = await team.plantTeamEntity('Envigado');
    const stranger = await team.plantMember(other, 'Auditor', 'otro');

    for (const userId of [stranger.userId, newId()]) {
      expect(await set(userId, 'disabled')).toEqual({ ok: false, error: 'not_found' });
    }
    expect(team.userOf(stranger.userId)?.status).toBe('active');
  });
});
