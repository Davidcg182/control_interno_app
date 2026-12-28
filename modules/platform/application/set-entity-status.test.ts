import { newId } from '@app/kernel/id';
import { err, ok } from '@app/kernel/result';
import { describe, expect, it } from 'vitest';
import { operatorEntityId } from '../domain/operator.ts';
import { acceptInvitation } from './accept-invitation.ts';
import type { ActivityLog } from './ports.ts';
import { inviteMember } from './invite-member.ts';
import { resumeSession } from './resume-session.ts';
import { setEntityStatus } from './set-entity-status.ts';
import { setMemberStatus } from './set-member-status.ts';
import { startSession } from './start-session.ts';
import { plantOperator } from './testing/operator-fixture.ts';
import { testIssuer } from './testing/sessions.ts';
import { createTeamFixture } from './testing/team-fixture.ts';

async function setup() {
  const team = createTeamFixture();
  const operator = await team.plantOperator();

  // A head, an auditor and a disabled one, all with a working account, and an invited one.
  const plantTown = async (name: string) => {
    const entityId = await team.plantTeamEntity(name);
    const plant = (role: string, person: string) => {
      const subject = `${person}-${name}`;
      team.identity.plant({
        subject,
        email: `${subject}@itagui.gov.co`,
        emailVerified: true,
        hasPassword: true,
      });
      return team.plantMember(entityId, role, subject);
    };
    const head = await plant('Jefe de Control', 'jefe');
    const auditor = await plant('Auditor', 'ana');
    const disabled = await plant('Auditor', 'luis');
    await setMemberStatus(team.deps, { actor: head, userId: disabled.userId, status: 'disabled' });
    const invitedId = newId();
    const invited = await inviteMember(team.deps, {
      actor: head,
      userId: invitedId,
      name: 'Marta',
      email: `marta-${name}@itagui.gov.co`,
      roleId: team.roleIdOf(entityId, 'Auxiliar'),
    });
    if (!invited.ok) throw new Error(invited.error);
    team.pendingRequests.plant(entityId);
    const subjects = {
      head: `jefe-${name}`,
      auditor: `ana-${name}`,
      disabled: `luis-${name}`,
      invited: team.subjectOf(invitedId) ?? '',
    };
    return { entityId, head, auditor, subjects };
  };
  const town = await plantTown('itagui');
  const other = await plantTown('envigado');
  team.platform.store.activityEntries.length = 0;

  const signIn = (subject: string) => startSession(team.deps, { issuer: testIssuer, subject });
  const open = async (subject: string) => {
    const started = await signIn(subject);
    if (!started.ok) throw new Error(started.error);
    return started.value.token;
  };
  const accept = (subject: string) =>
    acceptInvitation(team.deps, { issuer: testIssuer, subject, emailVerified: true });
  const enabled = ({ subjects }: typeof town) =>
    Object.fromEntries(
      Object.entries(subjects).map(([person, subject]) => [
        person,
        team.identity.store.find((a) => a.subject === subject)?.enabled,
      ]),
    );
  const set = (
    status: 'active' | 'deactivated',
    overrides: Partial<Parameters<typeof setEntityStatus>[1]> = {},
  ) =>
    setEntityStatus(team.deps, { actor: operator, entityId: town.entityId, status, ...overrides });
  const changes = () => team.platform.store.entityStatusChanges;
  const operatorActions = () =>
    team.actions().filter((action) => action.startsWith('operator:entity:'));

  return {
    team,
    operator,
    town,
    other,
    signIn,
    open,
    accept,
    enabled,
    set,
    changes,
    operatorActions,
  };
}

const everyone = { head: true, auditor: true, disabled: false, invited: true };
const nobody = { head: false, auditor: false, disabled: false, invited: false };
const synced = ok({ accounts: 'synced' });

describe('setEntityStatus: deactivating', () => {
  it('ends the open sessions and lets nobody in, not even with a working account (CA1, CA2)', async () => {
    const s = await setup();
    const token = await s.open(s.town.subjects.head);
    const otherToken = await s.open(s.other.subjects.head);
    s.team.identity.breakDown();

    expect(await s.set('deactivated')).toEqual(ok({ accounts: 'failed' }));

    expect(s.enabled(s.town)).toEqual(everyone);
    expect(s.team.platform.store.sessions.map(({ session }) => session.entityId)).toEqual([
      s.other.entityId,
    ]);
    expect(await resumeSession(s.team.deps, { token })).toEqual(err('no_session'));
    expect((await resumeSession(s.team.deps, { token: otherToken })).ok).toBe(true);
    expect(await s.signIn(s.town.subjects.auditor)).toEqual(err('unknown_identity'));
    expect(await s.accept(s.town.subjects.invited)).toEqual(err('no_invitation'));
    expect((await s.accept(s.other.subjects.invited)).ok).toBe(true);
  });

  it('disables the accounts of the active and the invited, and none of another entity (CA3)', async () => {
    const s = await setup();

    expect(await s.set('deactivated')).toEqual(synced);

    expect(s.enabled(s.town)).toEqual(nobody);
    expect(s.enabled(s.other)).toEqual(everyone);
  });

  it('cancels the pending requests of the entity, closed by the change itself (CA5)', async () => {
    const s = await setup();

    await s.set('deactivated');

    expect(s.team.pendingRequests.store).toEqual([
      { entityId: s.town.entityId, closureId: s.changes()[0]?.id },
      { entityId: s.other.entityId, closureId: null },
    ]);
  });

  it('keeps the change with its note, and an entry without it in the internal entity', async () => {
    const s = await setup();

    await s.set('deactivated', { note: ' Falta de pago ', correlationId: 'req-0123456789' });

    expect(s.changes()).toEqual([
      {
        id: expect.any(String) as string,
        entityId: s.town.entityId,
        status: 'deactivated',
        note: 'Falta de pago',
        changedByUserId: s.operator.userId,
        changedAt: s.team.clock.now(),
      },
    ]);
    expect(s.team.platform.store.activityEntries).toEqual([
      {
        id: s.changes()[0]?.id,
        entityId: operatorEntityId,
        recordedBy: s.operator.userId,
        origin: 'user',
        action: 'operator:entity:deactivated',
        subject: { type: 'entity', id: s.town.entityId },
        correlationId: 'req-0123456789',
        occurredAt: s.team.clock.now(),
      },
    ]);
  });

  it.each([undefined, '', '   '])('takes the note %j as none', async (note) => {
    const s = await setup();

    await s.set('deactivated', note === undefined ? {} : { note });

    expect(s.changes().map((change) => change.note)).toEqual([null]);
  });

  it('repeats without another change or entry, and completes the accounts (CA7, CA8)', async () => {
    const s = await setup();
    s.team.identity.breakDown();
    await s.set('deactivated', { note: 'Falta de pago' });
    s.team.identity.control.failing = [];

    expect(await s.set('deactivated', { note: 'Otra' })).toEqual(synced);

    expect(s.enabled(s.town)).toEqual(nobody);
    expect(s.changes().map((change) => change.note)).toEqual(['Falta de pago']);
    expect(s.operatorActions()).toEqual(['operator:entity:deactivated']);
  });

  it('completes, signed by its author, what a failed log left out when another operator retries', async () => {
    const s = await setup();
    const token = await s.open(s.town.subjects.head);
    const down: ActivityLog = {
      ...s.team.platform.activityLog,
      record: () => Promise.reject(new Error('activity log down')),
    };
    await expect(
      setEntityStatus(
        { ...s.team.deps, activityLog: down },
        { actor: s.operator, entityId: s.town.entityId, status: 'deactivated' },
      ),
    ).rejects.toThrow('activity log down');
    expect(await resumeSession(s.team.deps, { token })).toEqual(err('no_session'));

    const relief = await plantOperator(s.team.deps, 'relevo');
    expect(await s.set('deactivated', { actor: relief })).toEqual(synced);

    expect(
      s.team.platform.store.activityEntries.filter((e) => e.entityId === operatorEntityId),
    ).toMatchObject([{ id: s.changes()[0]?.id, recordedBy: s.operator.userId }]);
    expect(s.enabled(s.town)).toEqual(nobody);
    expect(s.team.pendingRequests.pendingOf(s.town.entityId)).toBe(0);
  });

  it('cuts the access also when the requests cannot be cancelled, and a retry cancels them', async () => {
    const s = await setup();
    s.team.pendingRequests.control.failing = true;
    await expect(s.set('deactivated')).rejects.toThrow('requests unavailable');
    expect(await s.signIn(s.town.subjects.head)).toEqual(err('unknown_identity'));
    s.team.pendingRequests.control.failing = false;

    expect(await s.set('deactivated')).toEqual(synced);

    expect(s.team.pendingRequests.pendingOf(s.town.entityId)).toBe(0);
    expect(s.operatorActions()).toHaveLength(1);
  });
});

describe('setEntityStatus: reactivating', () => {
  it('brings back who was active, with their role, and nobody the head had disabled (CA6)', async () => {
    const s = await setup();
    const token = await s.open(s.town.subjects.head);
    await s.set('deactivated');

    expect(await s.set('active')).toEqual(synced);

    expect(s.enabled(s.town)).toEqual(everyone);
    const back = await s.signIn(s.town.subjects.head);
    expect(back).toMatchObject({ ok: true, value: { actor: s.town.head } });
    expect(await s.signIn(s.town.subjects.disabled)).toEqual(err('unknown_identity'));
    expect((await s.accept(s.town.subjects.invited)).ok).toBe(true);
    expect(await resumeSession(s.team.deps, { token })).toEqual(err('no_session'));
    expect(s.team.pendingRequests.pendingOf(s.town.entityId)).toBe(0);
    expect(s.operatorActions()).toEqual([
      'operator:entity:deactivated',
      'operator:entity:reactivated',
    ]);
  });

  it('opens the entity although the provider is down, and a retry enables the accounts (CA7)', async () => {
    const s = await setup();
    await s.set('deactivated');
    s.team.identity.breakDown();

    expect(await s.set('active')).toEqual(ok({ accounts: 'failed' }));
    expect(s.enabled(s.town)).toEqual(nobody);
    s.team.identity.control.failing = [];
    expect(await s.set('active')).toEqual(synced);

    expect(s.enabled(s.town)).toEqual(everyone);
    expect(s.changes()).toHaveLength(2);
  });

  it('changes nothing in an entity that was never deactivated', async () => {
    const s = await setup();
    s.team.identity.breakDown();

    expect(await s.set('active')).toEqual(synced);

    expect(s.changes()).toEqual([]);
    expect(s.operatorActions()).toEqual([]);
  });
});

describe('setEntityStatus: who and where (CA9)', () => {
  it.each([
    ['does not exist', newId()],
    ['is the internal one', operatorEntityId],
  ])('does not know an entity that %s', async (_case, entityId) => {
    const s = await setup();

    expect(await s.set('deactivated', { entityId })).toEqual(err('unknown_entity'));
    expect(s.changes()).toEqual([]);
  });

  it('forbids a head of control, even in their own entity', async () => {
    const s = await setup();

    expect(await s.set('deactivated', { actor: s.town.head })).toEqual(err('forbidden'));
    expect(s.changes()).toEqual([]);
  });
});
