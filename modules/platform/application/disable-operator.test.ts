import { err, ok } from '@app/kernel/result';
import { describe, expect, it } from 'vitest';
import { disableOperator } from './disable-operator.ts';
import { resumeSession } from './resume-session.ts';
import { startSession } from './start-session.ts';
import { testIssuer } from './testing/sessions.ts';
import { createTeamFixture } from './testing/team-fixture.ts';

describe('disableOperator', () => {
  it('ends the access of the operator, open session included', async () => {
    const team = createTeamFixture();
    await team.plantOperator();
    const account = team.identity.plant({
      subject: 'operador',
      email: 'operador@plataforma.test',
      emailVerified: true,
    });
    const session = await startSession(team.deps, { issuer: testIssuer, subject: 'operador' });
    if (!session.ok) throw new Error(session.error);

    expect(await disableOperator(team.deps, { email: ' Operador@plataforma.test ' })).toEqual(
      ok({ account: 'synced' }),
    );
    expect(account.enabled).toBe(false);

    expect(await resumeSession(team.deps, { token: session.value.token })).toEqual(
      err('no_session'),
    );
  });

  it('does not know a person of another entity, nor a malformed email', async () => {
    const team = createTeamFixture();
    await team.plantOperator();
    const entityId = await team.plantTeamEntity('Itagüí');
    const head = await team.plantMember(entityId, 'Jefe de Control', 'jefe');

    expect(await disableOperator(team.deps, { email: 'jefe@itagui.gov.co' })).toEqual(
      err('unknown_operator'),
    );
    expect(await disableOperator(team.deps, { email: 'jefe' })).toEqual(err('invalid_email'));
    expect(team.userOf(head.userId)?.status).toBe('active');
  });

  it('ends their access although the provider is down, and repeating it completes the account', async () => {
    const team = createTeamFixture();
    const operator = await team.plantOperator();
    const email = 'operador@plataforma.test';
    const account = team.identity.plant({ subject: 'operador', email, emailVerified: true });
    team.identity.breakDown();

    expect(await disableOperator(team.deps, { email })).toEqual(ok({ account: 'failed' }));
    expect(team.userOf(operator.userId)?.status).toBe('disabled');

    team.identity.control.failing = [];
    expect(await disableOperator(team.deps, { email })).toEqual(ok({ account: 'synced' }));
    expect(account.enabled).toBe(false);
  });
});
