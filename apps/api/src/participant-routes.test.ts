import { auditListSchema, auditParticipantsSchema, auditSchema } from '@app/audits/contracts';
import { newId } from '@app/kernel/id';
import { startSession } from '@app/platform/application';
import { createTeamFixture, testIssuer } from '@app/platform/application/testing';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { type App, buildApp } from './app.ts';
import { createFakeIdentityProvider } from './identity/testing/fake-identity-provider.ts';
import { inMemoryDeps } from './testing/in-memory-deps.ts';

const publicOrigin = 'https://control-interno.test';
const opened: App[] = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map((app) => app.close()));
});

async function setup() {
  const team = createTeamFixture();
  const app = buildApp({
    config: { publicOrigin, cookieSecret: 's'.repeat(32), logLevel: 'warn', trustProxy: false },
    identityProvider: createFakeIdentityProvider().provider,
    ...inMemoryDeps(team.platform, team.clock.now).deps,
  });
  opened.push(app);
  const entityId = await team.plantTeamEntity('Itagüí');
  const other = await team.plantTeamEntity('Envigado');
  const person = async (entity: string, role: string, subject: string) => {
    const actor = await team.plantMember(entity, role, subject);
    const started = await startSession(team.deps, { issuer: testIssuer, subject });
    if (!started.ok) throw new Error(started.error);
    return { userId: actor.userId, cookie: `__Host-session=${started.value.token}` };
  };
  const lead = await person(entityId, 'Auditor', 'lider');
  const ana = await person(entityId, 'Auditor', 'ana');
  const aux = await person(entityId, 'Auxiliar', 'aux');
  const head = await person(entityId, 'Jefe de Control', 'jefe');
  const stranger = await person(other, 'Jefe de Control', 'otro');

  const send = (
    who: { cookie: string },
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    payload?: object,
  ) =>
    app.inject({
      method,
      url,
      headers: { cookie: who.cookie, origin: publicOrigin, 'idempotency-key': newId() },
      ...(payload === undefined ? {} : { payload }),
    });
  const created = await send(head, 'POST', '/api/audits', {
    title: 'Contratación',
    leadUserId: lead.userId,
  });
  const auditId = auditSchema.parse(created.json()).id;
  const participants = `/api/audits/${auditId}/participants`;
  const share = (who: { cookie: string }, userId: string) =>
    send(who, 'PUT', `${participants}/${userId}`);
  const unshare = (who: { cookie: string }, userId: string) =>
    send(who, 'DELETE', `${participants}/${userId}`);
  const detail = async (who: { cookie: string }) =>
    auditSchema.parse((await send(who, 'GET', `/api/audits/${auditId}`)).json());
  const edit = (who: { cookie: string }) =>
    send(who, 'PATCH', `/api/audits/${auditId}/regulations`, {
      add: ['LEY-87-1993'],
      remove: [],
    });

  return {
    app,
    lead,
    ana,
    aux,
    head,
    stranger,
    send,
    auditId,
    participants,
    share,
    unshare,
    detail,
    edit,
  };
}

const problem = (response: LightMyRequestResponse) => [
  response.statusCode,
  response.json<{ code: string }>().code,
];

describe('sharing an audit over HTTP', () => {
  it('lists participants and candidates, adds and removes', async () => {
    const s = await setup();

    expect((await s.share(s.lead, s.ana.userId)).statusCode).toBe(204);
    const listed = auditParticipantsSchema.parse(
      (await s.send(s.lead, 'GET', s.participants)).json(),
    );
    const removed = await s.unshare(s.lead, s.ana.userId);

    expect(listed.participants.map((p) => [p.displayName, p.role])).toEqual([
      ['lider', 'lead_auditor'],
      ['ana', 'auditor'],
    ]);
    expect(listed.canManage).toBe(true);
    expect(listed.candidates.map((c) => c.displayName)).toEqual(['aux', 'jefe']);
    expect(removed.statusCode).toBe(204);
    expect(problem(await s.send(s.ana, 'GET', `/api/audits/${s.auditId}`))).toEqual([
      404,
      'not_found',
    ]);
  });

  it('lets an added auditor edit and an added assistant only read', async () => {
    const s = await setup();
    await s.share(s.lead, s.ana.userId);
    await s.share(s.lead, s.aux.userId);

    expect((await s.detail(s.aux)).role).toBe('assistant');
    expect((await s.edit(s.ana)).statusCode).toBe(200);
    expect(problem(await s.edit(s.aux))).toEqual([403, 'forbidden']);
  });

  it('lets the head read, edit and share every audit without taking part', async () => {
    const s = await setup();

    const seen = await s.detail(s.head);
    const listed = auditListSchema.parse((await s.send(s.head, 'GET', '/api/audits')).json());

    expect([seen.role, seen.canManageParticipants]).toEqual([null, true]);
    expect(listed.audits.map((a) => a.id)).toEqual([s.auditId]);
    expect((await s.share(s.head, s.ana.userId)).statusCode).toBe(204);
    expect((await s.edit(s.head)).statusCode).toBe(200);
  });

  it('refuses sharing by who is not the lead, and removing the lead', async () => {
    const s = await setup();
    await s.share(s.lead, s.ana.userId);

    expect(problem(await s.share(s.ana, s.aux.userId))).toEqual([403, 'forbidden']);
    expect(problem(await s.unshare(s.head, s.lead.userId))).toEqual([
      409,
      'lead_cannot_be_removed',
    ]);
  });

  it('answers 404 across entities, for the audit and for the user', async () => {
    const s = await setup();

    for (const response of [
      await s.send(s.stranger, 'GET', s.participants),
      await s.share(s.stranger, s.stranger.userId),
      await s.unshare(s.stranger, s.lead.userId),
      await s.share(s.lead, s.stranger.userId),
      await s.unshare(s.lead, s.stranger.userId),
      await s.share(s.lead, newId()),
    ]) {
      expect(problem(response)).toEqual([404, 'not_found']);
    }
  });

  it('requires a session, the own origin and well-formed ids', async () => {
    const s = await setup();

    const anonymous = await s.send({ cookie: '' }, 'GET', s.participants);
    const malformed = await s.share(s.lead, 'no-uuid');
    const foreign = await s.app.inject({
      method: 'PUT',
      url: `${s.participants}/${s.ana.userId}`,
      headers: { cookie: s.lead.cookie, origin: 'https://evil.example' },
    });

    expect(problem(anonymous)).toEqual([401, 'unauthenticated']);
    expect(problem(malformed)).toEqual([400, 'validation_failed']);
    expect(problem(foreign)).toEqual([403, 'forbidden_origin']);
  });
});
