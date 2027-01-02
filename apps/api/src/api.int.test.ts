import { createFakePlanAdvisor } from '@app/audits/application/testing';
import { auditListSchema, auditSchema } from '@app/audits/contracts';
import { ownerPool, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { operatorEntityId } from '@app/platform/application';
import { createFakeIdentityAccounts } from '@app/platform/application/testing';
import { actorSchema, teamSchema } from '@app/platform/contracts';
import { testObjectStorage } from '@app/storage/testing';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.ts';
import {
  auditFormsOf,
  auditRegulationsOf,
  composeAnnualAuditPlans,
  composeAuditPlan,
  composeChecklist,
  composeAudits,
  composeEntityAdministration,
  composeEntityDocuments,
  composeFormTemplates,
  composePlatform,
  composeRegulationRequests,
  composeReminders,
  composeRegulationSearch,
  noEmbeddingModel,
  noMail,
  operatorRole,
  pendingEntityRequestsOf,
} from './composition-root.ts';
import { createFakeIdentityProvider } from './identity/testing/fake-identity-provider.ts';
import { corpusPlanter } from './testing/plant-corpus.ts';

const publicOrigin = 'https://control-interno.test';
const { db, close } = runtimeDatabase();
const accounts = createFakeIdentityAccounts();
const { issuer } = accounts.accounts;
const owner = ownerPool();
const platform = composePlatform(db, noMail, accounts.accounts);
const auditRegulations = auditRegulationsOf(composeRegulationSearch(db, noEmbeddingModel));
const audits = composeAudits(db, platform, auditRegulations);
const regulationRequests = composeRegulationRequests(db, platform);
const objectStorage = testObjectStorage();
const formTemplates = composeFormTemplates(db, platform, objectStorage, {
  convert: () => Promise.resolve({ ok: false, error: 'unavailable' }),
});
const corpus = await corpusPlanter({
  db,
  objectStorage,
  embedder: noEmbeddingModel,
  fetcher: { isAllowed: () => false, fetch: () => Promise.reject(new Error('no network')) },
});
const identity = createFakeIdentityProvider();
const app = buildApp({
  config: { publicOrigin, cookieSecret: 's'.repeat(32), logLevel: 'warn', trustProxy: false },
  identityProvider: identity.provider,
  sessions: platform,
  accessPolicy: platform.accessPolicy,
  team: platform,
  operator: {
    ...platform,
    ...composeEntityAdministration(
      db,
      platform,
      pendingEntityRequestsOf(regulationRequests),
      accounts.accounts,
    ),
  },
  formTemplates,
  documents: composeEntityDocuments(db, platform, { objectStorage, embedder: noEmbeddingModel }),
  regulations: { ...corpus.administration, ...regulationRequests },
  audits,
  checklist: composeChecklist(db, platform, auditRegulations, auditFormsOf(formTemplates)),
  auditPlan: composeAuditPlan(
    db,
    platform,
    auditRegulations,
    auditFormsOf(formTemplates),
    objectStorage,
    createFakePlanAdvisor(),
  ),
  annualAuditPlans: composeAnnualAuditPlans(db, platform, objectStorage),
  reminders: composeReminders(db, audits, noMail),
});

afterAll(async () => {
  await app.close();
  await close();
  await owner.end();
});

async function plantMember(entityId: string, role: string, displayName: string) {
  const roleId = await platform.roleIdByName({ entityId, name: role });
  if (!roleId) throw new Error(`${role} role missing`);
  const subject = newId();
  const user = await platform.registerUser({ entityId, displayName, issuer, subject, roleId });
  if (!user.ok) throw new Error(user.error);
  return { entityId, userId: user.value.userId, subject };
}

async function plantAuditor(name: string) {
  const entity = await platform.provisionEntity({ name });
  if (!entity.ok) throw new Error(entity.error);
  return plantMember(entity.value.entityId, 'Auditor', `Auditor de ${name}`);
}

async function plantOperator() {
  await platform.ensureOperatorEntity();
  const entityId = operatorEntityId;
  const roleId = await platform.roleIdByName({ entityId, name: operatorRole.name });
  if (!roleId) throw new Error('Operator role missing');
  const subject = newId();
  const user = { entityId, displayName: 'Operadora', issuer, subject, roleId };
  const registered = await platform.registerUser(user);
  if (!registered.ok) throw new Error(registered.error);
  const actor = await platform.resolveActor({ issuer, subject });
  if (!actor.ok) throw new Error(actor.error);
  return actor.value;
}

const sessionCookieOf = (response: LightMyRequestResponse) =>
  [response.headers['set-cookie'] ?? []]
    .flat()
    .find((cookie) => cookie.startsWith('__Host-session='))
    ?.split(';')[0] ?? '';

async function login(subject: string, claims: { emailVerified?: boolean } = {}): Promise<string> {
  const start = await app.inject({ method: 'GET', url: '/api/auth/login' });
  const state = new URL(String(start.headers.location)).searchParams.get('state') ?? '';
  const loginCookie = [start.headers['set-cookie'] ?? []].flat()[0]?.split(';')[0] ?? '';
  const code = identity.issueCode({ issuer, subject, ...claims });
  const done = await app.inject({
    method: 'GET',
    url: `/api/auth/callback?code=${code}&state=${state}`,
    headers: { cookie: loginCookie },
  });
  return sessionCookieOf(done);
}

const me = (cookie: string) => app.inject({ method: 'GET', url: '/api/me', headers: { cookie } });

const activityOf = async (userId: string) => {
  const { rows } = await owner.query<{ action: string; subject_type: string }>(
    'select action, subject_type from activity_log_entries where recorded_by = $1 order by occurred_at, id',
    [userId],
  );
  return rows;
};

const sessionRowsOf = async (userId: string) => {
  const { rows } = await owner.query('select id from sessions where user_id = $1', [userId]);
  return rows.length;
};

describe('API over the real composition root (two municipalities)', () => {
  it('resolves each auditor to its own entity, ends a disabled user at once and logs out', async () => {
    const a = await plantAuditor('Alcaldía A');
    const b = await plantAuditor('Alcaldía B');

    const cookieA = await login(a.subject);
    const cookieB = await login(b.subject);
    const actorA = actorSchema.parse((await me(cookieA)).json());
    const actorB = actorSchema.parse((await me(cookieB)).json());

    expect(actorA).toEqual({
      userId: a.userId,
      entityId: a.entityId,
      displayName: 'Auditor de Alcaldía A',
      capabilities: [
        'audits:access',
        'audits:audit:read',
        'audits:audit:update',
        'audits:checklist:update',
        'audits:participant:assign',
      ],
      modules: ['audits'],
    });
    expect(actorB.entityId).toBe(b.entityId);
    expect(await sessionRowsOf(a.userId)).toBe(1);

    await platform.disableUser({ entityId: a.entityId, userId: a.userId });
    expect((await me(cookieA)).statusCode).toBe(401);
    expect(await sessionRowsOf(a.userId)).toBe(0);

    const logout = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie: cookieB, origin: publicOrigin },
    });
    expect(logout.statusCode).toBe(200);
    expect(await sessionRowsOf(b.userId)).toBe(0);
    expect((await me(cookieB)).statusCode).toBe(401);
    expect(await activityOf(b.userId)).toEqual([
      { action: 'platform:session:started', subject_type: 'session' },
      { action: 'platform:session:ended', subject_type: 'session' },
    ]);
  });
});

describe('invitations over the real composition root', () => {
  it('lets an invited head in at the first login, who then invites, and hides the team from others', async () => {
    const email = `${newId()}@itagui.gov.co`;
    const tenant = await platform.inviteTenant({
      actor: await plantOperator(),
      entityId: newId(),
      entityName: 'Alcaldía C',
      email,
      name: 'Marta',
    });
    if (!tenant.ok) throw new Error(tenant.error);

    const account = accounts.store.find((a) => a.email === email);
    const cookie = await login(account?.subject ?? '', { emailVerified: true });
    const actor = actorSchema.parse((await me(cookie)).json());
    const team = await app.inject({ method: 'GET', url: '/api/team', headers: { cookie } });
    const { roles } = teamSchema.parse(team.json());
    const invited = await app.inject({
      method: 'POST',
      url: '/api/team/invitations',
      headers: { cookie, origin: publicOrigin, 'idempotency-key': newId() },
      payload: { name: 'Luis', email: `${newId()}@itagui.gov.co`, roleId: roles[1]?.id },
    });
    const other = await plantAuditor('Alcaldía D');
    const stranger = await app.inject({
      method: 'PUT',
      url: `/api/team/members/${other.userId}/status`,
      headers: { cookie, origin: publicOrigin },
      payload: { status: 'disabled' },
    });

    expect([actor.entityId, actor.displayName, actor.modules]).toEqual([
      tenant.value.entityId,
      'Marta',
      ['audits', 'platform', 'regulations'],
    ]);
    expect(roles.map((role) => role.name)).toEqual(['Jefe de Control', 'Auditor', 'Auxiliar']);
    expect(invited.statusCode).toBe(201);
    expect(stranger.statusCode).toBe(404);
  });
});

describe('audits over the real composition root (two municipalities)', () => {
  const createAudit = (cookie: string, key: string, leadUserId: string) =>
    app.inject({
      method: 'POST',
      url: '/api/audits',
      headers: { cookie, origin: publicOrigin, 'idempotency-key': key },
      payload: { title: 'Auditoría al proceso de contratación', leadUserId },
    });

  const putLead = (cookie: string, auditId: string, userId: string) =>
    app.inject({
      method: 'PUT',
      url: `/api/audits/${auditId}/lead`,
      headers: { cookie, origin: publicOrigin },
      payload: { userId },
    });

  const rowsOf = async (auditId: string) => {
    const audits = await owner.query('select id from audits where id = $1', [auditId]);
    const participants = await owner.query<{ user_id: string; role: string }>(
      'select user_id, role from audit_participants where audit_id = $1 order by role',
      [auditId],
    );
    const entries = await owner.query<{
      action: string;
      recorded_by: string;
      origin: string;
      correlation_id: string;
      details: Record<string, string>;
    }>(
      `select action, recorded_by, origin, correlation_id, details from activity_log_entries
        where subject_type = 'audit' and subject_id = $1 order by occurred_at, id`,
      [auditId],
    );
    return { audits: audits.rows.length, participants: participants.rows, entries: entries.rows };
  };

  const setup = async () => {
    const a = await plantAuditor('Alcaldía A');
    const b = await plantAuditor('Alcaldía B');
    const headA = await plantMember(a.entityId, 'Jefe de Control', 'Jefe A');
    const headB = await plantMember(b.entityId, 'Jefe de Control', 'Jefe B');
    return {
      a,
      b,
      headA,
      cookieHeadA: await login(headA.subject),
      cookieHeadB: await login(headB.subject),
      cookieA: await login(a.subject),
      cookieB: await login(b.subject),
    };
  };

  it('lets the head create once per key and assign, and records who leads', async () => {
    const { a, headA, cookieHeadA, cookieA } = await setup();
    const key = newId();

    const created = await createAudit(cookieHeadA, key, a.userId);
    const retried = await createAudit(cookieHeadA, key, a.userId);

    expect(created.statusCode).toBe(201);
    const audit = auditSchema.parse(created.json());
    expect(retried.json()).toEqual(created.json());
    expect(await rowsOf(audit.id)).toEqual({
      audits: 1,
      participants: [{ user_id: a.userId, role: 'lead_auditor' }],
      entries: [
        {
          action: 'audits:audit:created',
          recorded_by: headA.userId,
          origin: 'user',
          correlation_id: created.headers['x-correlation-id'],
          details: { leadUserId: a.userId },
        },
      ],
    });
    const listed = await app.inject({
      method: 'GET',
      url: '/api/audits',
      headers: { cookie: cookieA },
    });
    expect(auditListSchema.parse(listed.json()).audits.map((x) => [x.id, x.role])).toEqual([
      [audit.id, 'lead_auditor'],
    ]);

    expect((await putLead(cookieHeadA, audit.id, headA.userId)).statusCode).toBe(204);
    const changed = await rowsOf(audit.id);
    expect(changed.participants).toEqual([
      { user_id: headA.userId, role: 'lead_auditor' },
      { user_id: a.userId, role: 'auditor' },
    ]);
    expect(changed.entries.at(-1)).toMatchObject({
      action: 'audits:audit:lead_changed',
      details: { previousLeadUserId: a.userId, leadUserId: headA.userId },
    });
  });

  it('hides the audit from another entity and refuses its users as lead', async () => {
    const { a, b, cookieHeadA, cookieHeadB } = await setup();
    const audit = auditSchema.parse((await createAudit(cookieHeadA, newId(), a.userId)).json());

    const fromB = await app.inject({
      method: 'GET',
      url: `/api/audits/${audit.id}`,
      headers: { cookie: cookieHeadB },
    });
    const listB = await app.inject({
      method: 'GET',
      url: '/api/audits',
      headers: { cookie: cookieHeadB },
    });
    expect(fromB.statusCode).toBe(404);
    expect(fromB.json()).toMatchObject({ code: 'not_found' });
    expect(auditListSchema.parse(listB.json())).toEqual({ audits: [] });
    expect((await putLead(cookieHeadB, audit.id, b.userId)).statusCode).toBe(404);
    expect((await putLead(cookieHeadA, audit.id, b.userId)).json()).toMatchObject({
      status: 422,
      code: 'lead_not_assignable',
    });
    expect((await createAudit(cookieHeadA, newId(), b.userId)).statusCode).toBe(422);
    expect((await rowsOf(audit.id)).participants).toEqual([
      { user_id: a.userId, role: 'lead_auditor' },
    ]);
  });
});
