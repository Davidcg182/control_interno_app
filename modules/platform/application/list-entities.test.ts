import { newId } from '@app/kernel/id';
import { err } from '@app/kernel/result';
import { describe, expect, it } from 'vitest';
import { inviteTenant } from './invite-tenant.ts';
import { listEntities } from './list-entities.ts';
import { setEntityStatus } from './set-entity-status.ts';
import { createTeamFixture, days } from './testing/team-fixture.ts';

async function setup() {
  const team = createTeamFixture();
  const operator = await team.plantOperator();
  const entityId = await team.plantTeamEntity('Itagüí');
  const head = await team.plantMember(entityId, 'Jefe de Control', 'jefe');
  await team.plantMember(entityId, 'Auditor', 'ana');
  return { team, operator, entityId, head };
}

describe('listEntities', () => {
  it('lists every entity but the internal one, with its heads and nobody else', async () => {
    const { team, operator, entityId, head } = await setup();
    const createdAt = team.clock.now();
    team.clock.advanceMinutes(1);
    const invitedId = newId();
    await inviteTenant(team.deps, {
      actor: operator,
      entityId: invitedId,
      entityName: 'Envigado',
      email: 'marta@envigado.gov.co',
      name: 'Marta',
    });

    const listed = await listEntities(team.deps, { actor: operator });

    expect(listed).toEqual({
      ok: true,
      value: [
        {
          entityId: invitedId,
          name: 'Envigado',
          createdAt: team.clock.now(),
          status: 'active',
          deactivation: null,
          heads: [
            {
              userId: invitedId,
              displayName: 'Marta',
              email: 'marta@envigado.gov.co',
              status: 'invited',
              invitationExpiresAt: new Date('2026-12-09T08:01:00Z'),
              expired: false,
              emailStatus: 'sent',
            },
          ],
        },
        {
          entityId,
          name: 'Itagüí',
          createdAt,
          status: 'active',
          deactivation: null,
          heads: [
            {
              userId: head.userId,
              displayName: 'jefe',
              email: 'jefe@itagui.gov.co',
              status: 'active',
              invitationExpiresAt: null,
              expired: false,
              emailStatus: null,
            },
          ],
        },
      ],
    });
  });

  it('marks an expired invitation, and drops the email status once accepted', async () => {
    const { team, operator } = await setup();
    const invitedId = newId();
    await inviteTenant(team.deps, {
      actor: operator,
      entityId: invitedId,
      entityName: 'Envigado',
      email: 'marta@envigado.gov.co',
      name: 'Marta',
    });
    const headsNow = async () => {
      const listed = await listEntities(team.deps, { actor: operator });
      if (!listed.ok) throw new Error(listed.error);
      const heads = listed.value.find((e) => e.entityId === invitedId)?.heads;
      return heads?.map((h) => [h.status, h.expired, h.emailStatus]);
    };

    team.clock.advanceMinutes(days(7));
    expect(await headsNow()).toEqual([['invited', true, 'sent']]);
    await team.platform.team.change(invitedId, () => ({
      ok: true,
      value: { kind: 'set_status', userId: invitedId, status: 'active' },
    }));
    expect(await headsNow()).toEqual([['active', false, null]]);
  });

  it('keeps a deactivated entity in the list, with the date and the note, until it is back', async () => {
    const { team, operator, entityId } = await setup();
    const set = (status: 'active' | 'deactivated', note?: string) =>
      setEntityStatus(team.deps, {
        actor: operator,
        entityId,
        status,
        ...(note === undefined ? {} : { note }),
      });
    const listed = () => listEntities(team.deps, { actor: operator });

    await set('deactivated', 'Falta de pago');
    const at = team.clock.now();
    team.clock.advanceMinutes(5);
    expect(await listed()).toMatchObject({
      value: [{ entityId, status: 'deactivated', deactivation: { at, note: 'Falta de pago' } }],
    });

    await set('active');
    expect(await listed()).toMatchObject({
      value: [{ entityId, status: 'active', deactivation: null }],
    });
  });

  it('forbids a head of control', async () => {
    const { team, head } = await setup();

    expect(await listEntities(team.deps, { actor: head })).toEqual(err('forbidden'));
  });
});
