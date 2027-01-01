import { Writable } from 'node:stream';
import {
  addAuditParticipant,
  type AuditActor,
  changeAuditRegulations,
  saveAuditPlan,
} from '@app/audits/application';
import { completePlan, drawnSignature } from '@app/audits/application/testing';
import { auditPlanSchema, maxSignedPlanDocumentBytes } from '@app/audits/contracts';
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
const law87 = 'LEY-87-1993';
const pdf = Buffer.from('%PDF-1.7 firmado');
const reason = 'Cambió el alcance de la auditoría';
const opened: App[] = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map((app) => app.close()));
});

interface SendOptions {
  cookie?: string;
  key?: string | null;
  origin?: string;
  auditId?: string;
}

// An audit led by Ana whose plan has everything to be approved in the official FO-EM-03.
async function setup({ official = true } = {}) {
  const clock = fakeClock();
  const platform = createInMemoryPlatform({ now: clock.now });
  const { deps, auditForms, auditStore } = inMemoryDeps(platform, clock.now);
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
  const signInAs = async (subject: string, capabilities: string[], entityId: string) => {
    const role = await createRole(
      { ...platform, catalogs: testCatalogs },
      { entityId, name: subject, capabilities },
    );
    if (!role.ok) throw new Error(role.error);
    const user = await registerUser(platform, {
      entityId,
      displayName: subject,
      issuer: testIssuer,
      subject,
      roleId: role.value.roleId,
    });
    if (!user.ok) throw new Error(user.error);
    return { cookie: await signIn(subject), userId: user.value.userId };
  };
  const ana = await plantActiveUser(platform, 'A', 'sub-ana');
  const { entityId } = ana;
  const headUser = await plantHeadUser(platform, entityId, 'sub-jefe');
  const head: AuditActor = {
    entityId,
    userId: headUser.userId,
    modules: ['audits'],
    capabilities: [
      'audits:audit:read',
      'audits:audit:read_all',
      'audits:audit:update',
      'audits:audit:update_all',
      'audits:participant:assign_all',
    ],
  };
  const headCookie = await signIn('sub-jefe');
  const cookie = await signIn('sub-ana');
  const created = await app.inject({
    method: 'POST',
    url: '/api/audits',
    headers: { origin: publicOrigin, cookie: headCookie, 'idempotency-key': newId() },
    payload: { title: 'Contratación', leadUserId: ana.userId },
  });
  const auditId = created.json<{ id: string }>().id;
  const change = (add: string[]) =>
    deps.audits.changeAuditRegulations({
      actor: head,
      auditId,
      add,
      remove: [],
    } satisfies Parameters<typeof changeAuditRegulations>[1]);
  const save = (revision: number, content: Partial<typeof completePlan> = {}) =>
    deps.auditPlan.saveAuditPlan({
      actor: head,
      auditId,
      revision,
      content: { ...completePlan, ...content },
    } satisfies Parameters<typeof saveAuditPlan>[1]);
  await change([law87]);
  await save(0);
  if (official) {
    auditForms.plantVersion({
      entityId,
      code: 'FO-EM-03',
      formVersion: '02',
      effectiveFrom: '2019-05-21',
      signatureFields: ['leadAuditorSignature'],
    });
  }
  const send = (
    path: string,
    payload: object | Buffer,
    options: SendOptions & { contentType?: string } = {},
  ) =>
    app.inject({
      method: 'POST',
      url: `/api/audits/${options.auditId ?? auditId}/plan${path}`,
      headers: {
        origin: options.origin ?? publicOrigin,
        cookie: options.cookie ?? cookie,
        ...(options.key === null ? {} : { 'idempotency-key': options.key ?? newId() }),
        'content-type': options.contentType ?? 'application/json',
      },
      payload,
    });
  const planId = () => auditStore.plans.at(-1)?.id ?? '';
  return {
    platform,
    auditForms,
    auditStore,
    logs,
    entityId,
    auditId,
    headCookie,
    planId,
    save,
    signInAs,
    participate: (userId: string) =>
      deps.audits.addAuditParticipant({ actor: head, auditId, userId } satisfies Parameters<
        typeof addAuditParticipant
      >[1]),
    read: async () =>
      auditPlanSchema.parse(
        (
          await app.inject({
            method: 'GET',
            url: `/api/audits/${auditId}/plan`,
            headers: { cookie },
          })
        ).json(),
      ),
    approve: (body: object = {}, options: SendOptions = {}) =>
      send('/approval', { revision: 1, signatures: {}, ...body }, options),
    upload: (
      bytes: Buffer = pdf,
      options: SendOptions & { planId?: string; contentType?: string } = {},
    ) =>
      send(`/versions/${options.planId ?? planId()}/signed-documents`, bytes, {
        contentType: 'application/pdf',
        ...options,
      }),
    startVersion: (body: object = { reason }, options: SendOptions = {}) =>
      send('/versions', body, options),
    download: (documentId: string, options: SendOptions = {}) =>
      send(`/documents/${documentId}/downloads`, {}, options),
    recorded: (action: string) =>
      platform.store.activityEntries.filter((e) => e.action === `audits:plan:${action}`),
  };
}

const problem = (response: LightMyRequestResponse) => {
  const { status, code } = response.json<{ status: number; code: string }>();
  return [status, code];
};

describe('approving the plan over HTTP', () => {
  it('answers the approved plan, and repeats the answer to the same key (CA3, CA4, CA7)', async () => {
    const s = await setup();
    const key = newId();
    const body = { signatures: { lead_auditor: drawnSignature } };

    const first = await s.approve(body, { key });
    const again = await s.approve(body, { key });

    expect([first.statusCode, again.statusCode]).toEqual([200, 200]);
    expect(auditPlanSchema.parse(first.json())).toMatchObject({
      planId: s.planId(),
      version: 1,
      canEdit: false,
      canManage: true,
      missing: [],
      approval: { pendingSignatures: ['process_owner'], documents: [{ kind: 'approved' }] },
    });
    expect(again.json()).toEqual(first.json());
    expect(s.recorded('approved')).toHaveLength(1);
    expect(s.recorded('approved')[0]?.correlationId).toBe(first.headers['x-correlation-id']);
    expect(problem(await s.approve({ revision: 2 }, { key }))).toEqual([
      422,
      'idempotency_key_reused',
    ]);
    expect(problem(await s.approve())).toEqual([409, 'plan_approved']);
  });

  it('answers 400 with the empty boxes (CA2)', async () => {
    const s = await setup();
    await s.save(1, { scope: '', agenda: [] });

    const response = await s.approve({ revision: 2 });

    expect(problem(response)).toEqual([400, 'plan_incomplete']);
    expect(response.json()).toMatchObject({ fields: ['scope', 'agenda'] });
  });

  it('answers each refusal with its code (CA2, CA6)', async () => {
    const s = await setup();
    const signatures = { process_owner: drawnSignature };

    expect(problem(await s.approve({ revision: 0 }))).toEqual([409, 'plan_changed']);
    expect(problem(await s.approve({ signatures }))).toEqual([409, 'signature_not_in_form']);
    expect(problem(await s.approve({ signatures: { lead_auditor: [[[5, 5]]] } }))).toEqual([
      400,
      'signature_empty',
    ]);
    s.auditForms.store.failure = 'pdf_unavailable';
    expect(problem(await s.approve())).toEqual([503, 'pdf_unavailable']);
    s.auditForms.store.failure = 'busy';
    expect(problem(await s.approve())).toEqual([503, 'reader_busy']);
    s.auditForms.store.failure = 'failed';
    expect((await s.approve()).statusCode).toBe(500);
    expect(problem(await (await setup({ official: false })).approve())).toEqual([
      409,
      'official_form_required',
    ]);
    s.auditStore.selections.length = 0;
    expect(problem(await s.approve())).toEqual([409, 'regulations_required']);
    expect(s.auditStore.planVersions).toEqual([]);
  });

  it('takes strokes and never a picture (CA11)', async () => {
    const s = await setup();
    const line = drawnSignature[0] ?? [];
    const points = (count: number) => Array.from({ length: count }, (_, i) => [i % 600, 10]);

    for (const signature of [
      'data:image/png;base64,iVBORw0KGgo=',
      { image: 'iVBORw0KGgo=' },
      [[[-1, 0]]],
      [[[601, 0]]],
      [[[0, 201]]],
      [[[1.5, 2]]],
      [[[1, 2, 3]]],
      [points(3001)],
      [points(1501), points(1500)],
      Array.from({ length: 101 }, () => line),
    ]) {
      const response = await s.approve({ signatures: { lead_auditor: signature } });
      expect(problem(response)).toEqual([400, 'validation_failed']);
    }
    // Another app: this one already had its ten attempts of the minute.
    const other = await setup();
    expect(problem(await other.approve({ signatures: { auditor: drawnSignature } }))).toEqual([
      400,
      'validation_failed',
    ]);
    expect(
      (await other.approve({ signatures: { lead_auditor: [points(1500), points(1500)] } }))
        .statusCode,
    ).toBe(200);
  });

  it('takes two signatures with every point, and refuses a larger body', async () => {
    const s = await setup();
    const full = [Array.from({ length: 3000 }, () => [600, 200])];
    const largest = { lead_auditor: full, process_owner: full };

    expect(Buffer.byteLength(JSON.stringify(largest))).toBeLessThan(256 * 1024);
    expect((await s.approve({ signatures: largest })).statusCode).not.toBe(413);
    expect((await s.approve({ padding: 'x'.repeat(256 * 1024) })).statusCode).toBe(413);
  });

  it('asks for a session, the origin of the app and an Idempotency-Key', async () => {
    const s = await setup();

    expect((await s.approve({}, { cookie: '' })).statusCode).toBe(401);
    expect(problem(await s.approve({}, { origin: 'https://evil.example' }))).toEqual([
      403,
      'forbidden_origin',
    ]);
    expect(problem(await s.approve({}, { key: null }))).toEqual([400, 'validation_failed']);
  });

  it('limits how many approvals a minute may try', async () => {
    const s = await setup();
    for (let i = 0; i < 10; i++) await s.approve({ revision: 0 });

    expect((await s.approve()).statusCode).toBe(429);
  });
});

describe('who reaches these routes (CA1)', () => {
  type Setup = Awaited<ReturnType<typeof setup>>;
  const attempts = (s: Setup, options: SendOptions) => [
    s.approve({}, options),
    s.upload(pdf, options),
    s.startVersion({ reason }, options),
  ];

  it('answers 403 to a companion and to an assistant, who still download', async () => {
    const s = await setup();
    const reads = ['audits:access', 'audits:audit:read'];
    const companion = await s.signInAs('sub-acomp', [...reads, 'audits:audit:update'], s.entityId);
    const assistant = await s.signInAs('sub-aux', reads, s.entityId);
    for (const { userId } of [companion, assistant]) {
      expect((await s.participate(userId)).ok).toBe(true);
    }
    await s.approve();
    const documentId = (await s.read()).approval?.documents[0]?.id ?? '';

    for (const { cookie } of [companion, assistant]) {
      for (const response of await Promise.all(attempts(s, { cookie }))) {
        expect(problem(response)).toEqual([403, 'forbidden']);
      }
      expect((await s.download(documentId, { cookie })).statusCode).toBe(200);
    }
    expect((await s.startVersion({ reason }, { cookie: s.headCookie })).statusCode).toBe(201);
  });

  it('answers the same 404 to a colleague, another entity and an unknown audit', async () => {
    const s = await setup();
    await s.approve();
    const documentId = (await s.read()).approval?.documents[0]?.id ?? '';
    const capabilities = ['audits:access', 'audits:audit:read', 'audits:audit:update'];
    const colleague = await s.signInAs('sub-colega', capabilities, s.entityId);
    const { entityId } = await plantActiveUser(s.platform, 'B', 'sub-b');
    const outsider = await s.signInAs('sub-otra', capabilities, entityId);

    for (const options of [
      { cookie: colleague.cookie },
      { cookie: outsider.cookie },
      { auditId: newId() },
    ]) {
      for (const response of await Promise.all([
        ...attempts(s, options),
        s.download(documentId, options),
      ])) {
        expect(response.statusCode).toBe(404);
        expect(response.json()).toMatchObject({ code: 'not_found', detail: 'No such audit' });
      }
    }
  });
});

describe('the signed document over HTTP (CA8, CA9)', () => {
  it('is kept and downloaded as it came, and the same key keeps one', async () => {
    const s = await setup();
    await s.approve();
    const key = newId();

    const first = await s.upload(pdf, { key });
    await s.upload(pdf, { key });

    expect(first.statusCode).toBe(201);
    const { approval } = auditPlanSchema.parse(first.json());
    expect(approval?.pendingSignatures).toEqual([]);
    expect(approval?.documents.map((d) => d.kind)).toEqual(['signed', 'approved']);
    expect(s.recorded('signed_document_added')).toHaveLength(1);
    const other = Buffer.from('%PDF-1.7 otro');
    expect((await s.upload(other, { key })).statusCode).toBe(422);

    const downloaded = await s.download(approval?.documents[0]?.id ?? '', { key: null });
    expect(downloaded.rawPayload).toEqual(pdf);
    expect(downloaded.headers).toMatchObject({
      'content-type': 'application/pdf',
      'content-disposition': 'attachment; filename="FO-EM-03.pdf"',
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
    });
  });

  it('is only a PDF, up to 20 MB, of an approved plan in force', async () => {
    const s = await setup();
    expect(problem(await s.upload())).toEqual([409, 'plan_not_approved']);
    await s.approve();

    expect(problem(await s.upload(Buffer.from('PK word')))).toEqual([400, 'not_a_pdf']);
    expect((await s.upload(pdf, { contentType: 'image/png' })).statusCode).toBe(415);
    const large = Buffer.alloc(maxSignedPlanDocumentBytes + 1);
    expect(problem(await s.upload(large))).toEqual([413, 'payload_too_large']);
    expect(problem(await s.upload(pdf, { key: null }))).toEqual([400, 'validation_failed']);
    expect(problem(await s.upload(pdf, { planId: newId() }))).toEqual([404, 'not_found']);
    const annulled = s.planId();
    await s.startVersion();
    expect(problem(await s.upload(pdf, { planId: annulled }))).toEqual([409, 'plan_annulled']);
    expect(s.recorded('signed_document_added')).toEqual([]);
  });

  it('is not even read from who has no session or no permission', async () => {
    const s = await setup();
    const reader = await s.signInAs('sub-l', ['audits:access', 'audits:audit:read'], s.entityId);
    const large = Buffer.alloc(maxSignedPlanDocumentBytes + 1);

    expect((await s.upload(large, { cookie: '' })).statusCode).toBe(401);
    expect((await s.upload(large, { cookie: reader.cookie })).statusCode).toBe(403);
  });
});

describe('a new version over HTTP (CA10)', () => {
  it('answers the draft that opens, and the annulled one with its reason', async () => {
    const s = await setup();
    expect(problem(await s.startVersion())).toEqual([409, 'plan_not_approved']);
    await s.approve();
    for (const wrong of ['', 'corto', 'x'.repeat(501)]) {
      expect(problem(await s.startVersion({ reason: wrong }))).toEqual([400, 'validation_failed']);
    }
    const key = newId();

    const started = await s.startVersion({ reason }, { key });
    await s.startVersion({ reason }, { key });

    expect(started.statusCode).toBe(201);
    expect(auditPlanSchema.parse(started.json())).toMatchObject({
      version: 2,
      revision: 1,
      canEdit: true,
      approval: null,
      previousVersions: [{ version: 1, annulment: { reason }, documents: [{ kind: 'approved' }] }],
    });
    expect(s.recorded('version_started')).toHaveLength(1);
  });
});

describe('what the logs say (CA11)', () => {
  it('is neither a stroke, nor a name, nor the reason', async () => {
    const s = await setup();
    const marked = [
      [
        [123, 45],
        [456, 167],
      ],
    ];

    await s.approve({ signatures: { lead_auditor: marked } });
    await s.approve({ signatures: { lead_auditor: [[[123, 999]]] } });
    await s.startVersion();

    const everything = s.logs.join('') + JSON.stringify(s.platform.store.activityEntries);
    expect(everything).toContain('/plan/approval');
    for (const secret of ['123,45', '[123', 'Marta Ruiz', reason]) {
      expect(everything).not.toContain(secret);
    }
  });
});
