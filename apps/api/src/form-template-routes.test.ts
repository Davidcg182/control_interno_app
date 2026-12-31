import { Writable } from 'node:stream';
import { newId } from '@app/kernel/id';
import { startSession } from '@app/platform/application';
import {
  baseDesignOf,
  createTeamFixture,
  designTags,
  testIssuer,
} from '@app/platform/application/testing';
import {
  formTemplateListSchema,
  inspectedFormDesignSchema,
  maxFormDesignBytes,
  registeredFormVersionSchema,
} from '@app/platform/contracts';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { type App, buildApp } from './app.ts';
import { createFakeIdentityProvider } from './identity/testing/fake-identity-provider.ts';
import { inMemoryDeps } from './testing/in-memory-deps.ts';

const publicOrigin = 'https://control-interno.test';
const base = '/api/form-templates';
const docxType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const docx = Buffer.from('docx bytes');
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

const version = {
  code: 'FO-EM-05',
  formVersion: '02',
  title: 'Informe de auditoría',
  effectiveFrom: '2024-09-09',
  fileName: 'Informe_secreto.docx',
};
const queryOf = (values: object) => `?${new URLSearchParams({ ...values }).toString()}`;

async function setup() {
  const team = createTeamFixture();
  const logs: string[] = [];
  const { deps, formTemplates } = inMemoryDeps(team.platform, team.clock.now, team.mailer.mailer);
  formTemplates.designHasTags(designTags);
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
  const inspect = (query: object = {}, options: SendOptions = {}) =>
    send(
      'POST',
      `/inspections${queryOf({ code: version.code, fileName: version.fileName, ...query })}`,
      { contentType: docxType, payload: docx, ...options },
    );
  const register = (query: object = {}, options: SendOptions = {}) =>
    send('POST', queryOf({ ...version, ...query }), {
      key: newId(),
      contentType: docxType,
      payload: docx,
      ...options,
    });
  const registered = async (query: object = {}) =>
    registeredFormVersionSchema.parse((await register(query)).json()).versionId;
  const annul = (versionId: string, options: SendOptions = {}) =>
    send('PUT', `/versions/${versionId}/annulment`, {
      payload: { note: 'Archivo equivocado' },
      ...options,
    });
  const list = async (cookie = headCookie) =>
    formTemplateListSchema.parse((await send('GET', '', { cookie })).json()).formTemplates;
  const activity = () =>
    team.platform.store.activityEntries.filter((e) =>
      e.action.startsWith('platform:form_template:'),
    );
  return {
    formTemplates,
    logs,
    signIn,
    send,
    inspect,
    register,
    registered,
    annul,
    list,
    activity,
  };
}

const problem = (response: LightMyRequestResponse) => [
  response.statusCode,
  response.json<{ code: string }>().code,
];

const file = { payload: docx, contentType: docxType };
const routes: [Method, string, SendOptions][] = [
  ['GET', '', {}],
  ['GET', '/base/FO-EM-03', {}],
  ['POST', '/inspections?code=FO-EM-05&fileName=a.docx', file],
  ['POST', queryOf(version), { ...file, key: newId() }],
  ['PUT', `/versions/${newId()}/annulment`, { payload: { note: 'Error' } }],
];

describe('who may use the form routes (CA1)', () => {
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
    const tooLarge = { cookie, payload: Buffer.alloc(maxFormDesignBytes + 1) };

    expect(problem(await s.inspect({}, tooLarge))).toEqual([403, 'forbidden']);
    expect(problem(await s.register({}, tooLarge))).toEqual([403, 'forbidden']);
  });
});

describe('inspections', () => {
  it('gives the fields and the changes, storing nothing (CA4)', async () => {
    const s = await setup();
    await s.registered();
    s.formTemplates.designHasTags([
      ...designTags,
      { name: 'signature', kind: 'value', children: [] },
    ]);

    const inspected = await s.inspect({ optionalSections: 'findings' });

    expect(inspected.statusCode).toBe(200);
    expect(inspectedFormDesignSchema.parse(inspected.json())).toEqual({
      fields: [
        { name: 'auditTitle', kind: 'text', path: 'auditTitle', choosable: false },
        { name: 'findings', kind: 'condition', path: 'findings', choosable: true },
        { name: 'title', kind: 'text', path: 'findings.title', choosable: false },
        { name: 'signature', kind: 'text', path: 'signature', choosable: false },
      ],
      comparison: {
        formVersion: '02',
        added: ['title', 'signature'],
        removed: [],
        changed: [{ path: 'findings', from: 'list', to: 'condition' }],
      },
      knownFields: null,
    });
    expect(s.formTemplates.store.versions).toHaveLength(1);
    expect(s.formTemplates.store.objects.size).toBe(1);
  });

  it('tells no optional section from not saying it', async () => {
    const s = await setup();
    await s.registered({ optionalSections: 'findings' });
    const kindOf = async (query: object) =>
      inspectedFormDesignSchema.parse((await s.inspect(query)).json()).fields[1]?.kind;

    expect(await kindOf({})).toBe('condition');
    expect(await kindOf({ optionalSections: '' })).toBe('list');
  });
});

describe('files that are refused (CA5, CA13)', () => {
  it('says what to correct in the design', async () => {
    const s = await setup();
    s.formTemplates.designHasTags([{ name: 'Título', kind: 'value', children: [] }]);

    for (const refused of [await s.inspect(), await s.register()]) {
      expect(problem(refused)).toEqual([400, 'invalid_template']);
      expect(refused.json()).toMatchObject({
        issues: [{ type: 'invalid_field_name', path: 'Título' }],
      });
    }
    s.formTemplates.designIsRejected({
      ok: false,
      error: 'invalid_template_syntax',
      issues: [{ id: 'unclosed_loop', tag: 'findings' }, { id: 'malformed_xml' }],
    });
    expect((await s.inspect()).json()).toMatchObject({
      code: 'invalid_template',
      issues: [
        { type: 'syntax', id: 'unclosed_loop', path: 'findings' },
        { type: 'syntax', id: 'malformed_xml' },
      ],
    });
  });

  it('gives at most 50 problems of a design', async () => {
    const s = await setup();
    s.formTemplates.designHasTags(
      Array.from({ length: 60 }, (_, i) => ({
        name: `N-${String(i)}`,
        kind: 'value',
        children: [],
      })),
    );

    expect((await s.inspect()).json<{ issues: unknown[] }>().issues).toHaveLength(50);
  });

  it.each([
    ['not_a_docx', 400, 'not_a_docx'],
    ['macro_enabled', 400, 'macro_enabled'],
    ['external_content', 400, 'external_content'],
    ['too_large', 413, 'payload_too_large'],
    ['busy', 503, 'reader_busy'],
  ] as const)('answers %s with %i %s', async (error, status, code) => {
    const s = await setup();
    s.formTemplates.designIsRejected({ ok: false, error });

    expect(problem(await s.inspect())).toEqual([status, code]);
    expect(problem(await s.register())).toEqual([status, code]);
    expect(s.formTemplates.store.versions).toEqual([]);
  });

  it.each(['informe.py', 'informe.docx.png', 'informe.xlsx', 'informe.doc'])(
    'refuses the extension of %s without reading the file',
    async (fileName) => {
      const s = await setup();
      const expected = [400, 'unsupported_file_extension'];

      expect(problem(await s.inspect({ fileName }))).toEqual(expected);
      expect(problem(await s.register({ fileName }))).toEqual(expected);
      expect(s.formTemplates.store.inspected).toEqual([]);
    },
  );

  it('refuses another type, a file over the limit and a request without its data', async () => {
    const s = await setup();
    const tooLarge = { payload: Buffer.alloc(maxFormDesignBytes + 1) };

    for (const contentType of ['application/pdf', 'application/json', 'image/png']) {
      expect(problem(await s.inspect({}, { contentType }))).toEqual([
        415,
        'unsupported_media_type',
      ]);
    }
    expect(problem(await s.register({}, { contentType: 'text/plain' }))).toEqual([
      415,
      'unsupported_media_type',
    ]);
    expect(problem(await s.inspect({}, tooLarge))).toEqual([413, 'payload_too_large']);
    expect(problem(await s.register({}, tooLarge))).toEqual([413, 'payload_too_large']);
    for (const wrong of [
      { code: 'x' },
      { formVersion: 'v 1' },
      { title: 'ab' },
      { effectiveFrom: '2024-02-30' },
      { fileName: '' },
      { optionalSections: Array.from({ length: 51 }, (_, i) => `s${String(i)}`).join(',') },
    ]) {
      expect(problem(await s.register(wrong))).toEqual([400, 'validation_failed']);
    }
    expect(problem(await s.send('POST', queryOf(version), file))).toEqual([
      400,
      'validation_failed',
    ]);
    expect(s.formTemplates.store.versions).toEqual([]);
  });
});

describe('versions', () => {
  it('registers once although repeated, and its data never reaches the logs (CA11)', async () => {
    const s = await setup();
    const key = newId();

    const first = await s.register({}, { key });
    const retry = await s.register({}, { key });
    const otherBytes = await s.register({}, { key, payload: Buffer.from('otro') });

    expect(first.statusCode).toBe(201);
    expect(retry.json()).toEqual(first.json());
    expect(problem(otherBytes)).toEqual([422, 'idempotency_key_reused']);
    expect(await s.list()).toMatchObject([
      {
        code: 'FO-EM-05',
        versions: [{ formVersion: '02', status: 'effective', annullable: true }],
      },
    ]);
    expect(s.activity().map((e) => [e.action, e.id])).toEqual([
      ['platform:form_template:registered', first.json<{ versionId: string }>().versionId],
    ]);
    expect(s.logs.join('')).not.toMatch(/Informe/);
  });

  it('refuses a repeated version or date with 409', async () => {
    const s = await setup();
    await s.registered();

    expect(problem(await s.register({ effectiveFrom: '2025-01-01' }))).toEqual([
      409,
      'duplicate_version',
    ]);
    expect(problem(await s.register({ formVersion: '03' }))).toEqual([
      409,
      'duplicate_effective_date',
    ]);
  });

  it('annuls the last version once and takes its number again (CA7)', async () => {
    const s = await setup();
    const first = await s.registered({ formVersion: '01', effectiveFrom: '2023-01-15' });
    const last = await s.registered();

    expect(problem(await s.annul(first))).toEqual([409, 'not_latest']);
    const annulled = await s.annul(last);
    expect([annulled.statusCode, annulled.json()]).toEqual([
      200,
      { versionId: last, code: 'FO-EM-05' },
    ]);
    expect((await s.annul(last)).statusCode).toBe(200);

    expect((await s.list())[0]?.versions.map((v) => v.status)).toEqual(['annulled', 'effective']);
    expect((await s.register()).statusCode).toBe(201);
    expect(s.activity().filter((e) => e.action.endsWith(':annulled'))).toHaveLength(1);
  });

  it('neither shows nor annuls the versions of another entity (CA3)', async () => {
    const s = await setup();
    const versionId = await s.registered();
    const cookie = await s.signIn('otra-jefa');

    expect(await s.list(cookie)).toEqual([]);
    expect(problem(await s.annul(versionId, { cookie }))).toEqual([404, 'not_found']);
    expect(problem(await s.annul(newId()))).toEqual([404, 'not_found']);
    expect(problem(await s.annul('no-uuid'))).toEqual([400, 'validation_failed']);
    expect(problem(await s.annul(versionId, { payload: { note: ' ' } }))).toEqual([
      400,
      'validation_failed',
    ]);
  });
});

describe('a form the app fills', () => {
  const known = { code: 'FO-EM-03', title: 'Plan de auditoría' };

  it('is listed with its base design, which downloads as an attachment', async () => {
    const s = await setup();

    const listed = formTemplateListSchema.parse((await s.send('GET', '')).json());
    const base = await s.send('GET', '/base/FO-EM-03');

    expect(listed.baseForms).toEqual([known]);
    expect(base.statusCode).toBe(200);
    expect(base.headers).toMatchObject({
      'content-type': docxType,
      'content-disposition': 'attachment; filename="FO-EM-03.docx"',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    expect(base.rawPayload).toEqual(Buffer.from(baseDesignOf('FO-EM-03')));
    expect(problem(await s.send('GET', '/base/FO-EM-99'))).toEqual([404, 'not_found']);
  });

  it('is refused with a tag the app does not know, and told what it lacks (CA6)', async () => {
    const s = await setup();
    s.formTemplates.designHasTags([
      { name: 'objetivo', kind: 'value', children: [] },
      { name: 'agenda', kind: 'value', children: [] },
    ]);

    const inspected = inspectedFormDesignSchema.parse((await s.inspect(known)).json());
    const refused = await s.register(known);

    expect(inspected.knownFields).toMatchObject({
      unknown: ['objetivo'],
      mismatched: [{ path: 'agenda', expected: 'list', found: 'text' }],
      missing: expect.arrayContaining(['objective']) as string[],
    });
    expect(problem(refused)).toEqual([400, 'invalid_template']);
    expect(refused.json()).toMatchObject({
      issues: [
        { type: 'unknown_field', path: 'objetivo' },
        { type: 'wrong_kind', path: 'agenda' },
      ],
    });
  });
});
