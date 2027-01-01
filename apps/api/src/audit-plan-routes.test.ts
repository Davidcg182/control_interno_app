import { Writable } from 'node:stream';
import { auditPlanLimits, auditPlanSchema, type AuditPlanContentDto } from '@app/audits/contracts';
import { completeStep } from '@app/audits/application';
import { newId } from '@app/kernel/id';
import { createRole, registerUser, startSession } from '@app/platform/application';
import {
  createInMemoryPlatform,
  fakeClock,
  plantActiveUser,
  plantHeadUser,
  testCatalogs,
  testIssuer,
} from '@app/platform/application/testing';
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

const law87 = 'LEY-87-1993';
const emptyPlan: AuditPlanContentDto = {
  startDate: '',
  endDate: '',
  auditNumber: '',
  objective: '',
  auditedArea: '',
  auditedProcess: '',
  processOwner: '',
  otherNotified: '',
  scope: '',
  resources: '',
  risksAndOpportunities: '',
  otherReferenceDocuments: '',
  methodology: '',
  observations: '',
  openingDate: '',
  openingTime: '',
  openingPlace: '',
  closingDate: '',
  closingTime: '',
  closingPlace: '',
  criteria: [],
  agenda: [],
};
const emptyRow: AuditPlanContentDto['agenda'][number] = {
  activity: '',
  auditee: '',
  auditor: '',
  date: '',
  startTime: '',
  endTime: '',
  place: '',
};

// An audit led by Ana on one norm, in an entity whose official FO-EM-03 is the version 02.
async function setup() {
  const clock = fakeClock();
  const platform = createInMemoryPlatform({ now: clock.now });
  const { deps, auditForms, auditStore, audits } = inMemoryDeps(platform, clock.now);
  const logs: string[] = [];
  const app = buildApp({
    config: { publicOrigin, cookieSecret: 's'.repeat(32), logLevel: 'info', trustProxy: false },
    identityProvider: createFakeIdentityProvider().provider,
    ...deps,
    logStream: new Writable({
      write(chunk: Buffer, _encoding, done) {
        logs.push(chunk.toString());
        done();
      },
    }),
  });
  opened.push(app);
  const signIn = async (subject: string) => {
    const started = await startSession(
      { ...platform, catalogs: testCatalogs, now: clock.now },
      { issuer: testIssuer, subject },
    );
    if (!started.ok) throw new Error(started.error);
    return `__Host-session=${started.value.token}`;
  };
  const ana = await plantActiveUser(platform, 'A', 'sub-ana');
  await plantHeadUser(platform, ana.entityId, 'sub-jefe');
  const headCookie = await signIn('sub-jefe');
  const created = await app.inject({
    method: 'POST',
    url: '/api/audits',
    headers: { origin: publicOrigin, cookie: headCookie, 'idempotency-key': newId() },
    payload: { title: 'Contratación', leadUserId: ana.userId },
  });
  const auditId = created.json<{ id: string }>().id;
  await app.inject({
    method: 'PATCH',
    url: `/api/audits/${auditId}/regulations`,
    headers: { origin: publicOrigin, cookie: headCookie },
    payload: { add: [law87], remove: [] },
  });
  auditForms.plantVersion({
    entityId: ana.entityId,
    code: 'FO-EM-03',
    formVersion: '02',
    effectiveFrom: '2019-05-21',
  });
  const cookie = await signIn('sub-ana');
  const plan = `/api/audits/${auditId}/plan`;
  return {
    platform,
    auditForms,
    logs,
    signIn,
    ana,
    auditId,
    auditStore,
    audits,
    headCookie,
    read: (options: { cookie?: string; url?: string } = {}) =>
      app.inject({
        method: 'GET',
        url: options.url ?? plan,
        headers: { cookie: options.cookie ?? cookie },
      }),
    save: (
      content: object,
      options: { revision?: unknown; cookie?: string; origin?: string; url?: string } = {},
    ) =>
      app.inject({
        method: 'PUT',
        url: options.url ?? plan,
        headers: { origin: options.origin ?? publicOrigin, cookie: options.cookie ?? cookie },
        payload: {
          revision: options.revision ?? 0,
          content: { ...emptyPlan, ...content },
        },
      }),
    download: (
      payload: object = { output: 'docx' },
      options: { cookie?: string; origin?: string; url?: string } = {},
    ) =>
      app.inject({
        method: 'POST',
        url: `${options.url ?? plan}/downloads`,
        headers: { origin: options.origin ?? publicOrigin, cookie: options.cookie ?? cookie },
        payload,
      }),
    form: (options: { cookie?: string; url?: string } = {}) =>
      app.inject({
        method: 'GET',
        url: `${options.url ?? plan}/form`,
        headers: { cookie: options.cookie ?? cookie },
      }),
  };
}

const problem = (response: LightMyRequestResponse) => [
  response.statusCode,
  response.json<{ code: string }>().code,
];

describe('POST /api/audits/:auditId/plan/downloads', () => {
  it.each([
    ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['pdf', 'application/pdf'],
  ])('gives the %s as an attachment nobody caches (CA1, CA2)', async (output, contentType) => {
    const s = await setup();

    const response = await s.download({ output });

    expect(response.statusCode).toBe(200);
    expect(response.headers).toMatchObject({
      'content-type': contentType,
      'content-disposition': `attachment; filename="FO-EM-03.${output}"`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    expect(response.json()).toMatchObject({ leadAuditor: 'sub-ana' });
    expect(s.auditForms.store.rendered.map((r) => r.output)).toEqual([output]);
  });

  it('leaves the download in the activity log with the id of the request (CA10)', async () => {
    const s = await setup();

    await s.download();

    const [entry] = s.platform.store.activityEntries.filter(
      (e) => e.action === 'audits:audit:plan_downloaded',
    );
    expect(entry).toMatchObject({ recordedBy: s.ana.userId, origin: 'user' });
    expect(s.logs.join('')).toContain(entry?.correlationId);
  });

  it.each([
    ['busy', 503, 'reader_busy'],
    ['pdf_unavailable', 503, 'pdf_unavailable'],
    ['failed', 500, 'internal_error'],
  ] as const)('answers %s with %i %s and no detail', async (failure, status, code) => {
    const s = await setup();
    s.auditForms.store.failure = failure;

    const response = await s.download({ output: 'pdf' });

    expect(problem(response)).toEqual([status, code]);
    expect(response.json()).not.toHaveProperty('detail');
  });

  it('refuses another output, a wrong id, no session and a foreign origin', async () => {
    const s = await setup();

    for (const wrong of [{ output: 'xlsx' }, {}]) {
      expect(problem(await s.download(wrong))).toEqual([400, 'validation_failed']);
    }
    const wrongId = { url: '/api/audits/no-uuid/plan' };
    expect(problem(await s.download(undefined, wrongId))).toEqual([400, 'validation_failed']);
    expect(problem(await s.download(undefined, { cookie: '' }))).toEqual([401, 'unauthenticated']);
    const foreign = await s.download(undefined, { origin: 'https://evil.test' });
    expect(foreign.statusCode).toBe(403);
    expect(s.auditForms.store.rendered).toEqual([]);
  });

  it('limits how many documents a minute may ask for', async () => {
    const s = await setup();
    for (let i = 0; i < 20; i++) await s.download();

    expect((await s.download()).statusCode).toBe(429);
  });

  it('writes no name of a person in the logs', async () => {
    const s = await setup();

    await s.download();

    expect(s.logs.join('')).not.toMatch(/sub-ana|Contratación/);
  });
});

describe('a plan without norms (CA9)', () => {
  it('has no document: 409 regulations_required', async () => {
    const s = await setup();
    s.auditStore.selections = [];

    expect(problem(await s.download())).toEqual([409, 'regulations_required']);
    expect(s.auditForms.store.rendered).toEqual([]);
  });
});

describe('GET and PUT /api/audits/:auditId/plan', () => {
  it('saves what was written, answers it and records it with the id of the request (CA1, CA11)', async () => {
    const s = await setup();
    const content = {
      ...emptyPlan,
      objective: 'Verificar el proceso',
      criteria: [{ regulationCode: law87, text: 'Artículo 2' }],
      agenda: [{ ...emptyRow, activity: 'Apertura' }],
    };
    expect((await s.read()).json()).toMatchObject({
      planId: null,
      content: emptyPlan,
      revision: 0,
      canEdit: true,
      lastChange: null,
      approval: null,
      previousVersions: [],
    });

    const saved = await s.save(content);

    expect(saved.statusCode).toBe(200);
    expect(auditPlanSchema.parse(saved.json())).toMatchObject({
      content,
      revision: 1,
      canEdit: true,
      lastChange: { displayName: 'sub-ana', at: expect.any(String) as string },
    });
    expect((await s.read({ cookie: s.headCookie })).json()).toEqual(saved.json());
    const entries = s.platform.store.activityEntries.filter(
      (e) => e.action === 'audits:audit:plan_updated',
    );
    expect(entries).toEqual([
      expect.objectContaining({
        recordedBy: s.ana.userId,
        correlationId: saved.headers['x-correlation-id'],
      }),
    ]);
  });

  it('lets the head save without taking part, and a repeat change nothing', async () => {
    const s = await setup();
    const cookie = s.headCookie;

    await s.save({ scope: 'x' }, { cookie });
    const repeated = await s.save({ scope: 'x' }, { cookie });

    expect(repeated.statusCode).toBe(200);
    expect(repeated.json()).toMatchObject({ revision: 1 });
  });

  it('answers 409 plan_changed to who read it before somebody else saved (CA4)', async () => {
    const s = await setup();
    await s.save({ scope: 'Del Jefe' }, { cookie: s.headCookie });

    expect(problem(await s.save({ scope: 'Del líder' }))).toEqual([409, 'plan_changed']);
    expect((await s.read()).json()).toMatchObject({ content: { scope: 'Del Jefe' } });
  });

  it('answers 409 to a criterion on a norm that is not of the audit (CA5)', async () => {
    const s = await setup();
    const criteria = [{ regulationCode: 'DEC-1083-2015', text: '' }];

    expect(problem(await s.save({ criteria }))).toEqual([409, 'criterion_regulation_not_chosen']);
  });

  it('answers 409 plan_approved once the step is completed (CA12)', async () => {
    const s = await setup();
    await s.audits.updateProgress(s.ana.entityId, s.auditId, (n) => completeStep(n, 'plan'));

    expect(problem(await s.save({ scope: 'x' }))).toEqual([409, 'plan_approved']);
    expect((await s.read()).json()).toMatchObject({ canEdit: false });
  });

  it('answers 400 with the fields whose dates are out of order (CA8)', async () => {
    const s = await setup();

    const response = await s.save({
      startDate: '2026-12-10',
      endDate: '2026-12-09',
      agenda: [emptyRow, { ...emptyRow, startTime: '10:00', endTime: '10:00' }],
    });

    expect(problem(response)).toEqual([400, 'plan_dates_out_of_order']);
    expect(response.json()).toMatchObject({ fields: ['endDate', 'agenda.1.endTime'] });
  });

  it.each([
    ['a null character', { scope: 'a\u0000b' }],
    ['half of a pair', { scope: 'a\ud83d' }],
    ['a text that is too long', { auditedArea: 'x'.repeat(auditPlanLimits.short + 1) }],
    ['a day that does not exist', { startDate: '2026-02-30' }],
    ['a field that is missing', { scope: undefined }],
  ])('answers 400 validation_failed to %s', async (_case, content) => {
    const s = await setup();

    expect(problem(await s.save(content))).toEqual([400, 'validation_failed']);
    expect(s.auditStore.plans).toEqual([]);
  });

  it('answers 400 to a revision that is not a count', async () => {
    const s = await setup();

    for (const revision of [-1, 1.5, '0', 2 ** 31]) {
      expect(problem(await s.save({}, { revision }))).toEqual([400, 'validation_failed']);
    }
  });

  it('takes a plan with every limit full, and refuses a larger body', async () => {
    const s = await setup();
    const { short, long, criterion, criteria, agenda } = auditPlanLimits;
    // Three bytes each: the most a character of the length counted can take.
    const text = (length: number) => '€'.repeat(length);
    const longFields = [
      ...['objective', 'otherNotified', 'scope', 'resources', 'risksAndOpportunities'],
      ...['otherReferenceDocuments', 'methodology', 'observations'],
    ];
    const shortFields = [
      ...['auditNumber', 'auditedArea', 'auditedProcess', 'processOwner'],
      ...['openingPlace', 'closingPlace'],
    ];
    const cell = text(short);
    const full = {
      ...emptyPlan,
      ...Object.fromEntries(longFields.map((name) => [name, text(long)])),
      ...Object.fromEntries(shortFields.map((name) => [name, cell])),
      startDate: '2026-12-10',
      endDate: '2026-12-10',
      openingDate: '2026-12-10',
      openingTime: '08:00',
      closingDate: '2026-12-10',
      closingTime: '08:00',
      criteria: Array.from({ length: criteria }, () => ({
        regulationCode: law87,
        text: text(criterion),
      })),
      agenda: Array.from({ length: agenda }, () => ({
        activity: cell,
        auditee: cell,
        auditor: cell,
        date: '2026-12-10',
        startTime: '08:00',
        endTime: '09:00',
        place: cell,
      })),
    };

    const response = await s.save(full);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ content: full });
    const tooLarge = await s.save({ scope: 'x'.repeat(512 * 1024) }, { revision: 1 });
    expect(problem(tooLarge)).toEqual([413, 'payload_too_large']);
  });

  it('asks for a session and the origin of the app', async () => {
    const s = await setup();

    expect(problem(await s.read({ cookie: '' }))).toEqual([401, 'unauthenticated']);
    expect(problem(await s.save({ scope: 'x' }, { cookie: '' }))).toEqual([401, 'unauthenticated']);
    expect(problem(await s.save({ scope: 'x' }, { origin: 'https://evil.test' }))).toEqual([
      403,
      'forbidden_origin',
    ]);
    expect(s.auditStore.plans).toEqual([]);
  });

  it('writes nothing of the plan in the logs, saved or refused', async () => {
    const s = await setup();

    await s.save({ scope: 'Texto reservado', processOwner: 'Marta Ruiz' });
    await s.save({ scope: 'Texto reservado', startDate: 'Marta Ruiz' });
    await s.download();

    expect(s.logs.join('')).not.toMatch(/reservado|Marta/);
  });
});

describe('GET /api/audits/:auditId/plan/form', () => {
  it('says which version the plan would use (CA5)', async () => {
    const s = await setup();

    expect((await s.form()).json()).toMatchObject({ source: 'official', formVersion: '02' });
    s.auditForms.store.versions = [];
    expect((await s.form()).json()).toMatchObject({
      source: 'provisional',
      formVersion: null,
      signers: ['lead_auditor', 'process_owner'],
    });
  });
});

describe('who may reach the plan (CA7)', () => {
  it('answers the same 404 to a colleague, another entity and an unknown audit', async () => {
    const s = await setup();
    await plantActiveUser(s.platform, 'B', 'sub-otra');
    const colleagueRole = await createRole(
      { roles: s.platform.roles, catalogs: testCatalogs },
      {
        entityId: s.ana.entityId,
        name: 'Lectura',
        capabilities: ['audits:access', 'audits:audit:read'],
      },
    );
    if (!colleagueRole.ok) throw new Error(colleagueRole.error);
    await registerUser(s.platform, {
      entityId: s.ana.entityId,
      displayName: 'Colega',
      issuer: testIssuer,
      subject: 'sub-colega',
      roleId: colleagueRole.value.roleId,
    });
    const unknown = { url: `/api/audits/${newId()}/plan` };
    const refused = [
      { cookie: await s.signIn('sub-otra') },
      { cookie: await s.signIn('sub-colega') },
      unknown,
    ];

    for (const options of refused) {
      expect(problem(await s.download(undefined, options))).toEqual([404, 'not_found']);
      expect(problem(await s.form(options))).toEqual([404, 'not_found']);
      expect(problem(await s.read(options))).toEqual([404, 'not_found']);
    }
    // The colleague cannot edit any audit, so they are refused before looking for this one.
    for (const options of [refused[0], unknown]) {
      expect(problem(await s.save({ scope: 'x' }, options))).toEqual([404, 'not_found']);
    }
    expect(s.auditStore.plans).toEqual([]);
  });

  it('lets a companion and an assistant read the plan and not save it (CA2)', async () => {
    const s = await setup();
    await s.save({ scope: 'Vigencia 2026' });
    for (const [role, capabilities] of [
      ['auditor', ['audits:access', 'audits:audit:read', 'audits:audit:update']],
      ['assistant', ['audits:access', 'audits:audit:read']],
    ] as const) {
      const created = await createRole(
        { roles: s.platform.roles, catalogs: testCatalogs },
        { entityId: s.ana.entityId, name: `Rol ${role}`, capabilities: [...capabilities] },
      );
      if (!created.ok) throw new Error(created.error);
      const user = await registerUser(s.platform, {
        entityId: s.ana.entityId,
        displayName: role,
        issuer: testIssuer,
        subject: `sub-${role}`,
        roleId: created.value.roleId,
      });
      if (!user.ok) throw new Error(user.error);
      await s.audits.addParticipant({
        entityId: s.ana.entityId,
        auditId: s.auditId,
        userId: user.value.userId,
        role,
      });
      const cookie = await s.signIn(`sub-${role}`);

      expect((await s.read({ cookie })).json()).toMatchObject({
        content: { scope: 'Vigencia 2026' },
        canEdit: false,
      });
      expect(problem(await s.save({ scope: 'x' }, { cookie, revision: 1 }))).toEqual([
        403,
        'forbidden',
      ]);
    }
  });

  it('is forbidden without audits:audit:read', async () => {
    const s = await setup();
    const role = await createRole(
      { roles: s.platform.roles, catalogs: testCatalogs },
      { entityId: s.ana.entityId, name: 'Sin lectura', capabilities: ['audits:access'] },
    );
    if (!role.ok) throw new Error(role.error);
    await registerUser(s.platform, {
      entityId: s.ana.entityId,
      displayName: 'Sin lectura',
      issuer: testIssuer,
      subject: 'sub-nada',
      roleId: role.value.roleId,
    });
    const cookie = await s.signIn('sub-nada');

    expect(problem(await s.download(undefined, { cookie }))).toEqual([403, 'forbidden']);
    expect(problem(await s.form({ cookie }))).toEqual([403, 'forbidden']);
    expect(problem(await s.read({ cookie }))).toEqual([403, 'forbidden']);
    expect(problem(await s.save({ scope: 'x' }, { cookie }))).toEqual([403, 'forbidden']);
  });
});
