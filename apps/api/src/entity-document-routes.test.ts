import { Writable } from 'node:stream';
import { newId } from '@app/kernel/id';
import { startSession } from '@app/platform/application';
import { createTeamFixture, testIssuer } from '@app/platform/application/testing';
import {
  layoutBytes,
  procedureLines,
  statuteLines,
  testDocuments,
} from '@app/regulations/application/testing';
import {
  entityDocumentListSchema,
  maxEntityDocumentBytes,
  registeredEntityDocumentSchema,
  retiredEntityDocumentSchema,
} from '@app/regulations/contracts';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { type App, buildApp } from './app.ts';
import { createFakeIdentityProvider } from './identity/testing/fake-identity-provider.ts';
import { inMemoryDeps } from './testing/in-memory-deps.ts';

const publicOrigin = 'https://control-interno.test';
const base = '/api/regulations/documents';
const pdf = Buffer.from(layoutBytes(procedureLines));
const otherText = Buffer.from(layoutBytes(procedureLines.slice(0, 2)));
const opened: App[] = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map((app) => app.close()));
});

type Method = 'GET' | 'POST' | 'PUT';
interface SendOptions {
  cookie?: string;
  key?: string;
  origin?: string;
  contentType?: string;
  payload?: object | Buffer;
}

const { code, title, kind, officialVersion, effectiveFrom } = testDocuments.procedure;
const document = {
  code,
  title,
  kind,
  officialVersion,
  effectiveFrom,
  note: 'Motivo secreto',
  fileName: 'Procedimiento_secreto.pdf',
};
const queryOf = (values: object) => `?${new URLSearchParams({ ...values }).toString()}`;
const retirement = { retiredFrom: '2026-01-01', note: 'Reemplazado' };

async function setup() {
  const team = createTeamFixture();
  const logs: string[] = [];
  const { deps, regulations } = inMemoryDeps(team.platform, team.clock.now, team.mailer.mailer);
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
  await team.plantOperator();
  const entityId = await team.plantTeamEntity('Itagüí');
  for (const [role, subject] of [
    ['Jefe de Control', 'jefe'],
    ['Auditor', 'auditor'],
    ['Auxiliar', 'auxiliar'],
  ] as const) {
    await team.plantMember(entityId, role, subject);
  }
  await team.plantMember(await team.plantTeamEntity('Bello'), 'Jefe de Control', 'otra-jefa');
  const signIn = async (subject: string) => {
    const started = await startSession(team.deps, { issuer: testIssuer, subject });
    if (!started.ok) throw new Error(started.error);
    return `__Host-session=${started.value.token}`;
  };
  const headCookie = await signIn('jefe');
  const send = (method: Method, url: string, options: SendOptions = {}) =>
    app.inject({
      method,
      url: `${base}${url}`,
      headers: {
        origin: options.origin ?? publicOrigin,
        cookie: options.cookie ?? headCookie,
        ...(options.key === undefined ? {} : { 'idempotency-key': options.key }),
        ...(options.contentType === undefined ? {} : { 'content-type': options.contentType }),
      },
      ...(options.payload === undefined ? {} : { payload: options.payload }),
    });
  const register = (query: object = {}, options: SendOptions = {}) =>
    send('POST', queryOf({ ...document, ...query }), {
      key: newId(),
      contentType: 'application/pdf',
      payload: pdf,
      ...options,
    });
  const registered = async (query: object = {}, options: SendOptions = {}) =>
    registeredEntityDocumentSchema.parse((await register(query, options)).json()).versionId;
  const retire = (options: SendOptions = {}, ofCode: string = code) =>
    send('POST', `/${ofCode}/retirements`, { key: newId(), payload: retirement, ...options });
  const annul = (type: 'versions' | 'retirements', id: string, options: SendOptions = {}) =>
    send('PUT', `/${type}/${id}/annulment`, { payload: { note: 'Equivocado' }, ...options });
  const list = async (cookie = headCookie) =>
    entityDocumentListSchema.parse((await send('GET', '', { cookie })).json()).documents;
  const activity = () =>
    team.platform.store.activityEntries
      .filter((e) => e.action.startsWith('regulations:document:'))
      .map((e) => e.action);
  return { regulations, logs, signIn, send, register, registered, retire, annul, list, activity };
}

const problem = (response: LightMyRequestResponse) => [
  response.statusCode,
  response.json<{ code: string }>().code,
];

const file = { payload: pdf, contentType: 'application/pdf' };
const note = { payload: { note: 'Error' } };
const routes: [Method, string, SendOptions][] = [
  ['GET', '', {}],
  ['POST', queryOf(document), { ...file, key: newId() }],
  ['POST', '/PR-EM-01/retirements', { payload: retirement, key: newId() }],
  ['PUT', `/versions/${newId()}/annulment`, note],
  ['PUT', `/retirements/${newId()}/annulment`, note],
];

describe('who may use the document routes (CA1)', () => {
  it.each(routes)('%s %s: 401 without a session, 403 to every other role', async (...route) => {
    const [method, url, options] = route;
    const s = await setup();

    expect(problem(await s.send(method, url, { ...options, cookie: '' }))).toEqual([
      401,
      'unauthenticated',
    ]);
    for (const subject of ['auditor', 'auxiliar', 'operador']) {
      const cookie = await s.signIn(subject);
      expect(problem(await s.send(method, url, { ...options, cookie }))).toEqual([
        403,
        'forbidden',
      ]);
    }
  });

  it.each(routes.filter(([method]) => method !== 'GET'))(
    '%s %s: 403 from another origin',
    async (method, url, options) => {
      const s = await setup();

      expect(
        problem(await s.send(method, url, { ...options, origin: 'https://evil.example' })),
      ).toEqual([403, 'forbidden_origin']);
    },
  );

  it('decides the permission before reading the file', async () => {
    const s = await setup();
    const cookie = await s.signIn('auditor');
    const payload = Buffer.alloc(maxEntityDocumentBytes + 1);

    expect(problem(await s.register({}, { cookie, payload }))).toEqual([403, 'forbidden']);
  });
});

describe('registering a document', () => {
  it('gives the pages and sections, once although repeated (CA8, CA11)', async () => {
    const s = await setup();
    const key = newId();

    const first = await s.register({}, { key });
    const retry = await s.register({}, { key });

    expect(first.statusCode).toBe(201);
    expect(registeredEntityDocumentSchema.parse(first.json())).toEqual({
      status: 'created',
      versionId: expect.any(String) as unknown,
      pageCount: 2,
      sectionCount: 4,
    });
    expect(retry.json()).toEqual(first.json());
    expect(problem(await s.register({}, { key, payload: otherText }))).toEqual([
      422,
      'idempotency_key_reused',
    ]);
    expect(s.regulations.store.entityVersions).toHaveLength(1);
    expect(s.activity()).toEqual(['regulations:document:registered']);
    expect(s.logs.join('')).not.toContain('secreto');
  });

  it('gives the model a time limit', async () => {
    const s = await setup();
    let limited: AbortSignal | undefined;
    s.regulations.duringEmbedding((signal) => {
      limited = signal;
      return Promise.resolve();
    });

    await s.register();

    expect(limited?.aborted).toBe(false);
  });

  it.each([
    'not_a_pdf',
    'encrypted',
    'no_text',
    'too_large',
    'too_many_pages',
    'timeout',
    'unreadable',
  ] as const)('answers 400 for a file that is %s, storing nothing (CA13)', async (reason) => {
    const s = await setup();
    s.regulations.readerFails(reason);

    const refused = await s.register();

    expect(problem(refused)).toEqual([400, 'document_unreadable']);
    expect(refused.json()).toMatchObject({ reason });
    expect(s.regulations.store.entityVersions).toEqual([]);
    expect(s.regulations.store.objects.size).toBe(0);
  });

  it('answers 503 while another file is read or without the model', async () => {
    const s = await setup();
    s.regulations.embedderFails();
    expect(problem(await s.register())).toEqual([503, 'embedding_unavailable']);
    s.regulations.readerFails('busy');
    expect(problem(await s.register())).toEqual([503, 'reader_busy']);
  });

  it('answers 503 without telling the cause once the quota of the day is spent', async () => {
    const s = await setup();
    s.regulations.embedderFails('embedding_quota_exhausted');

    const refused = await s.register();

    expect(problem(refused)).toEqual([503, 'service_limit_reached']);
    expect(refused.body).not.toMatch(/quota|model|embedding/i);
  });

  it.each(['informe.py', 'informe.pdf.png', 'informe.docx'])(
    'refuses the extension of %s without reading the file (CA13)',
    async (fileName) => {
      const s = await setup();
      s.regulations.readerFails('unreadable');

      expect(problem(await s.register({ fileName }))).toEqual([400, 'unsupported_file_extension']);
    },
  );

  it('refuses another type and a file over the limit', async () => {
    const s = await setup();

    for (const contentType of ['text/plain', 'application/json', 'image/png']) {
      expect(problem(await s.register({}, { contentType }))).toEqual([
        415,
        'unsupported_media_type',
      ]);
    }
    const payload = Buffer.alloc(maxEntityDocumentBytes + 1);
    expect(problem(await s.register({}, { payload }))).toEqual([413, 'payload_too_large']);
    expect(s.regulations.store.entityVersions).toEqual([]);
  });

  it('refuses wrong data and a request without its key', async () => {
    const s = await setup();
    for (const wrong of [
      { code: 'LEY-87-1993' },
      { title: 'ab' },
      { kind: 'manual' },
      { officialVersion: '' },
      { effectiveFrom: '2024-02-30' },
      { note: ' ' },
      { fileName: '' },
    ]) {
      expect(problem(await s.register(wrong))).toEqual([400, 'validation_failed']);
    }
    expect(problem(await s.send('POST', queryOf(document), file))).toEqual([
      400,
      'validation_failed',
    ]);
    expect(s.regulations.store.entityVersions).toEqual([]);
  });

  it('answers the conflicts with what is stored, and a text without sections', async () => {
    const s = await setup();
    await s.registered();
    const other = { payload: otherText };

    expect(problem(await s.register({}, other))).toEqual([409, 'effective_from_not_after_current']);
    expect(problem(await s.register({ title: 'Otro título' }, other))).toEqual([
      409,
      'document_conflict',
    ]);
    const untitled = Buffer.from(layoutBytes(procedureLines.slice(1, 2)));
    expect(problem(await s.register({}, { payload: untitled }))).toEqual([400, 'no_sections']);
    expect((await s.register({ effectiveFrom: '2025-01-01' })).json()).toMatchObject({
      status: 'unchanged',
    });
  });
});

describe('the history of a document', () => {
  it('lists the documents of the entity of the session (CA3)', async () => {
    const s = await setup();
    const versionId = await s.registered();
    const statute = Buffer.from(layoutBytes(statuteLines));
    const { sourceFile: fileName, ...details } = testDocuments.statute;
    await s.registered({ ...details, fileName }, { payload: statute });

    expect(await s.list()).toMatchObject([
      { code: 'PR-EM-01', status: 'effective', events: [{ id: versionId, annullable: true }] },
      { code: testDocuments.statute.code },
    ]);
    expect(await s.list(await s.signIn('otra-jefa'))).toEqual([]);
  });

  it('retires once although repeated, and annuls the retirement (CA9, CA11)', async () => {
    const s = await setup();
    await s.registered();
    const key = newId();

    const first = await s.retire({ key });
    const retry = await s.retire({ key });

    expect(first.statusCode).toBe(201);
    const { retirementId } = retiredEntityDocumentSchema.parse(first.json());
    expect(retry.json()).toEqual(first.json());
    expect(
      problem(await s.retire({ key, payload: { ...retirement, retiredFrom: '2026-02-01' } })),
    ).toEqual([422, 'idempotency_key_reused']);
    expect((await s.list())[0]?.status).toBe('retired');

    const annulled = await s.annul('retirements', retirementId);
    expect([annulled.statusCode, annulled.json()]).toEqual([200, { code: 'PR-EM-01' }]);
    expect((await s.annul('retirements', retirementId)).statusCode).toBe(200);
    expect((await s.list())[0]?.status).toBe('effective');
    expect(s.activity()).toEqual([
      'regulations:document:registered',
      'regulations:document:retired',
      'regulations:document:annulled',
    ]);
  });

  it('annuls only the last event', async () => {
    const s = await setup();
    const first = await s.registered();
    const last = await s.registered({ effectiveFrom: '2025-01-01' }, { payload: otherText });

    expect(problem(await s.annul('versions', first))).toEqual([409, 'not_latest']);
    expect((await s.annul('versions', last)).statusCode).toBe(200);
    expect((await s.annul('versions', first)).statusCode).toBe(200);
    expect(problem(await s.retire())).toEqual([409, 'nothing_to_retire']);
  });

  it('refuses to retire twice, or before the version', async () => {
    const s = await setup();
    await s.registered();
    const from = (retiredFrom: string) => ({ payload: { ...retirement, retiredFrom } });

    expect(problem(await s.retire(from('2024-09-09')))).toEqual([
      409,
      'retired_from_not_after_current',
    ]);
    await s.retire();
    expect(problem(await s.retire(from('2027-01-01')))).toEqual([409, 'already_retired']);
  });

  it('answers 404 for what belongs to another entity or does not exist (CA3)', async () => {
    const s = await setup();
    const versionId = await s.registered();
    const cookie = await s.signIn('otra-jefa');
    const notFound = [404, 'not_found'];

    expect(problem(await s.annul('versions', versionId, { cookie }))).toEqual(notFound);
    expect(problem(await s.retire({ cookie }))).toEqual(notFound);
    expect(problem(await s.annul('versions', newId()))).toEqual(notFound);
    expect(problem(await s.annul('retirements', versionId))).toEqual(notFound);
    expect(problem(await s.retire({}, 'PR-EM-99'))).toEqual(notFound);
  });

  it('asks for the reason and the date', async () => {
    const s = await setup();
    const versionId = await s.registered();
    const invalid = [400, 'validation_failed'];

    expect(problem(await s.annul('versions', versionId, { payload: { note: ' ' } }))).toEqual(
      invalid,
    );
    expect(problem(await s.annul('versions', 'x'))).toEqual(invalid);
    expect(problem(await s.retire({ payload: { note: 'x' } }))).toEqual(invalid);
  });
});
