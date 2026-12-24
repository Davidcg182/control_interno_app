import { createHash } from 'node:crypto';
import { Writable } from 'node:stream';
import { newId } from '@app/kernel/id';
import { operatorEntityId, startSession } from '@app/platform/application';
import { createTeamFixture, testIssuer } from '@app/platform/application/testing';
import { ingestCorpusSource } from '@app/regulations/application';
import { regulationText, testGuide, testSources } from '@app/regulations/application/testing';
import {
  corpusOverviewSchema,
  corpusVersionComparisonSchema,
  maxGuideFileBytes,
} from '@app/regulations/contracts';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { type App, buildApp } from './app.ts';
import { createFakeIdentityProvider } from './identity/testing/fake-identity-provider.ts';
import { inMemoryDeps } from './testing/in-memory-deps.ts';

const publicOrigin = 'https://control-interno.test';
const base = '/api/operator/regulations';
const law = testSources.ley87;
const pdf = Buffer.from('%PDF-1.7 contenido');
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
  const signIn = async (subject: string) => {
    const started = await startSession(team.deps, { issuer: testIssuer, subject });
    if (!started.ok) throw new Error(started.error);
    return `__Host-session=${started.value.token}`;
  };
  const operatorCookie = await signIn('operador');
  const send = (method: Method, url: string, options: SendOptions = {}) =>
    app.inject({
      method,
      url: `${base}${url}`,
      headers: {
        origin: options.origin ?? publicOrigin,
        cookie: options.cookie ?? operatorCookie,
        ...(options.key === undefined ? {} : { 'idempotency-key': options.key }),
        ...(options.contentType === undefined ? {} : { 'content-type': options.contentType }),
      },
      ...(options.payload === undefined ? {} : { payload: options.payload }),
    });
  const add = (source: object = law, key = newId()) =>
    send('POST', '/sources', { key, payload: source });
  const upload = (options: SendOptions & { query?: string; code?: string } = {}) =>
    send(
      'POST',
      `/sources/${options.code ?? testGuide.code}/files${options.query ?? '?officialVersion=5&fileName=Guia_V5.pdf'}`,
      { key: newId(), contentType: 'application/pdf', payload: pdf, ...options },
    );
  const candidate = async (text: string) => {
    regulations.serve(law.url, regulationText({ '12': [text] }));
    const ingested = await ingestCorpusSource(regulations.deps, { code: law.code });
    if (!ingested.ok) throw new Error(ingested.error);
    return ingested.value.versionId;
  };
  const activity = () =>
    team.platform.store.activityEntries.filter((e) => e.action.startsWith('regulations:'));
  return { team, regulations, logs, signIn, send, add, upload, candidate, activity };
}

const problem = (response: LightMyRequestResponse) => [
  response.statusCode,
  response.json<{ code: string }>().code,
];
const approval = { effectiveFrom: '2026-12-09', note: 'Carga inicial' };
const retirement = { retiredFrom: '2027-01-01', note: 'Derogada' };
const reactivation = { effectiveFrom: '2027-03-01', note: 'Se retiró por error' };

const anyId = newId();
const routes: [Method, string, SendOptions][] = [
  ['GET', '', {}],
  ['POST', '/sources', { payload: law }],
  ['POST', `/sources/${law.code}/ingestions`, {}],
  [
    'POST',
    `/sources/${testGuide.code}/files?officialVersion=5&fileName=g.pdf`,
    { payload: pdf, contentType: 'application/pdf' },
  ],
  ['POST', `/sources/${law.code}/retirements`, { payload: retirement }],
  ['POST', `/sources/${law.code}/reactivations`, { payload: reactivation }],
  ['GET', '/requests', {}],
  [
    'PUT',
    `/requests/${anyId}/${anyId}/resolution`,
    { payload: { outcome: 'fulfilled', response: 'Lista' } },
  ],
  ['GET', `/versions/${anyId}/comparison`, {}],
  ['PUT', `/versions/${anyId}/approval`, { payload: approval }],
  ['PUT', `/versions/${anyId}/dismissal`, { payload: { note: 'Mal leída' } }],
];

describe('who may use the operator regulation routes (CA1)', () => {
  it.each(routes)('%s %s: 401 without a session, 403 to every entity role', async (...route) => {
    const [method, url, options] = route;
    const s = await setup();
    const request = { key: newId(), ...options };

    expect(problem(await s.send(method, url, { ...request, cookie: '' }))).toEqual([
      401,
      'unauthenticated',
    ]);
    for (const subject of ['jefe', 'auditor', 'auxiliar']) {
      const cookie = await s.signIn(subject);
      expect(problem(await s.send(method, url, { ...request, cookie }))).toEqual([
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
        problem(
          await s.send(method, url, { key: newId(), ...options, origin: 'https://evil.example' }),
        ),
      ).toEqual([403, 'forbidden_origin']);
    },
  );

  it.each(routes.filter(([method]) => method === 'POST'))(
    '%s %s: 400 without an Idempotency-Key',
    async (method, url, options) => {
      const s = await setup();

      expect(problem(await s.send(method, url, options))).toEqual([400, 'validation_failed']);
    },
  );
});

describe('sources', () => {
  it('registers a source and lists it, signed once although repeated (CA3, CA10)', async () => {
    const s = await setup();
    const key = newId();

    const added = await s.add(law, key);
    const retried = await s.add(law, key);
    const listed = corpusOverviewSchema.parse((await s.send('GET', '')).json());

    expect([added.statusCode, added.json()]).toEqual([201, { code: law.code }]);
    expect(retried.statusCode).toBe(201);
    expect(listed.sources).toMatchObject([
      { code: law.code, title: law.title, state: { status: 'none' }, candidates: [] },
    ]);
    expect(s.activity()).toMatchObject([
      { action: 'regulations:source:added', entityId: operatorEntityId },
    ]);
  });

  it.each([
    ['another prefix', { ...law, kind: 'decree' }, 'validation_failed'],
    ['a malformed code', { ...law, code: 'Ley 87' }, 'validation_failed'],
    ['no https', { ...law, url: law.url.replace('https', 'http') }, 'validation_failed'],
    [
      'a host out of the list',
      { ...law, url: 'https://evil.example/x' },
      'source_host_not_allowed',
    ],
    ['a decree that compiles nowhere', testSources.dec648, 'unknown_compiles_into'],
  ])('refuses %s with 400', async (_case, source, code) => {
    const s = await setup();

    expect(problem(await s.add(source))).toEqual([400, code]);
  });

  it('refuses a registered code with 409 and a reused key with 422', async () => {
    const s = await setup();
    const key = newId();
    await s.add(law, key);

    expect(problem(await s.add(law))).toEqual([409, 'source_already_registered']);
    expect(problem(await s.add(testSources.dec1083, key))).toEqual([422, 'idempotency_key_reused']);
  });
});

describe('ingestions', () => {
  it('accepts an ingestion with 202 and shows it in progress, launched once (CA4)', async () => {
    const s = await setup();
    await s.add();
    const key = newId();
    const url = `/sources/${law.code}/ingestions`;

    const accepted = await s.send('POST', url, { key });
    const retried = await s.send('POST', url, { key });
    const second = await s.send('POST', url, { key: newId() });
    const listed = corpusOverviewSchema.parse((await s.send('GET', '')).json());

    const { ingestionId } = accepted.json<{ ingestionId: string }>();
    expect([accepted.statusCode, retried.json()]).toEqual([202, { ingestionId }]);
    expect(problem(second)).toEqual([409, 'ingestion_in_progress']);
    expect(listed.sources[0]?.lastIngestion).toMatchObject({ id: ingestionId, status: 'running' });
    expect(new Set(s.regulations.store.launched.map((job) => job.ingestionId))).toEqual(
      new Set([ingestionId]),
    );
  });

  it('takes the articles to load, which are part of the request (CA7, CA8)', async () => {
    const s = await setup();
    await s.add();
    await s.add(testGuide);
    const key = newId();
    const ingest = (articlePrefixes: unknown, code: string = law.code, ingestionKey = newId()) =>
      s.send('POST', `/sources/${code}/ingestions`, {
        key: ingestionKey,
        payload: { articlePrefixes },
      });

    expect(problem(await ingest(['art. 5']))).toEqual([400, 'validation_failed']);
    expect(problem(await ingest(Array.from({ length: 21 }, String)))).toEqual([
      400,
      'validation_failed',
    ]);
    expect(problem(await ingest(['5'], testGuide.code))).toEqual([400, 'validation_failed']);
    expect((await ingest(['12.', '5'], law.code, key)).statusCode).toBe(202);
    expect(problem(await ingest(['5'], law.code, key))).toEqual([422, 'idempotency_key_reused']);
    expect(s.regulations.store.ingestions).toMatchObject([{ articlePrefixes: ['5', '12'] }]);
  });

  it('answers 404 for an unknown source and 409 for a guide without its file', async () => {
    const s = await setup();
    await s.add(testGuide);

    expect(
      problem(await s.send('POST', '/sources/LEY-1-1900/ingestions', { key: newId() })),
    ).toEqual([404, 'not_found']);
    expect(
      problem(await s.send('POST', `/sources/${testGuide.code}/ingestions`, { key: newId() })),
    ).toEqual([409, 'source_needs_file']);
  });

  it('takes the PDF of a guide, and its name never reaches the logs (CA5)', async () => {
    const s = await setup();
    await s.add(testGuide);
    const key = newId();

    const accepted = await s.upload({ key });
    const otherBytes = await s.upload({ key, payload: Buffer.from('%PDF-1.7 otro') });

    expect(accepted.statusCode).toBe(202);
    expect(problem(otherBytes)).toEqual([422, 'idempotency_key_reused']);
    const rawObjectKey = `regulations/${testGuide.code}/${createHash('sha256').update(pdf).digest('hex')}.pdf`;
    expect(s.regulations.store.ingestions[0]?.file).toEqual({
      officialVersion: '5',
      sourceFile: 'Guia_V5.pdf',
      rawObjectKey,
    });
    expect(Buffer.from(s.regulations.store.objects.get(rawObjectKey) ?? [])).toEqual(pdf);
    expect(s.logs.join('')).not.toContain('Guia_V5');
  });

  it('refuses what is not a PDF, too large, of another type or without its data', async () => {
    const s = await setup();
    await s.add(testGuide);
    await s.add(law);

    expect(problem(await s.upload({ payload: Buffer.from('PK zip') }))).toEqual([400, 'not_a_pdf']);
    expect(problem(await s.upload({ query: '?officialVersion=5&fileName=Guia.pdf.py' }))).toEqual([
      400,
      'unsupported_file_extension',
    ]);
    expect(problem(await s.upload({ query: '?fileName=g.pdf' }))).toEqual([
      400,
      'validation_failed',
    ]);
    expect(problem(await s.upload({ contentType: 'text/plain' }))).toEqual([
      415,
      'unsupported_media_type',
    ]);
    expect(problem(await s.upload({ contentType: 'application/json', payload: {} }))).toEqual([
      415,
      'unsupported_media_type',
    ]);
    const tooLarge = Buffer.concat([pdf, Buffer.alloc(maxGuideFileBytes)]);
    expect(problem(await s.upload({ payload: tooLarge }))).toEqual([413, 'payload_too_large']);
    expect(problem(await s.upload({ code: law.code }))).toEqual([409, 'source_needs_url']);
    expect(problem(await s.upload({ code: 'GUIA-X' }))).toEqual([404, 'not_found']);
    expect(s.regulations.store.ingestions).toEqual([]);
  });

  it('decides the permission before reading the PDF', async () => {
    const s = await setup();
    const tooLarge = Buffer.concat([pdf, Buffer.alloc(maxGuideFileBytes)]);

    expect(problem(await s.upload({ cookie: await s.signIn('jefe'), payload: tooLarge }))).toEqual([
      403,
      'forbidden',
    ]);
  });

  it('keeps the small body limit everywhere else', async () => {
    const s = await setup();

    expect(problem(await s.add({ ...law, title: 'x'.repeat(200_000) }))).toEqual([
      413,
      'payload_too_large',
    ]);
    expect(
      problem(
        await s.send('POST', '/sources', {
          key: newId(),
          contentType: 'application/pdf',
          payload: pdf,
        }),
      ),
    ).toEqual([415, 'unsupported_media_type']);
  });
});

describe('versions', () => {
  it('compares, approves and lists the effective version (CA7, CA10)', async () => {
    const s = await setup();
    await s.add();
    const versionId = await s.candidate('Funciones.');
    const url = `/versions/${versionId}`;

    const compared = corpusVersionComparisonSchema.parse(
      (await s.send('GET', `${url}/comparison`)).json(),
    );
    const approved = await s.send('PUT', `${url}/approval`, { payload: approval });
    const repeated = await s.send('PUT', `${url}/approval`, { payload: approval });

    expect(compared.units).toMatchObject([{ change: 'added' }]);
    expect([approved.statusCode, approved.json()]).toEqual([
      200,
      { versionId, sourceCode: law.code, effectiveFrom: approval.effectiveFrom },
    ]);
    expect(repeated.statusCode).toBe(200);
    expect(s.activity().filter((e) => e.action === 'regulations:version:approved')).toHaveLength(1);
    expect(
      problem(await s.send('PUT', `${url}/dismissal`, { payload: { note: 'Tarde' } })),
    ).toEqual([409, 'already_approved']);
    expect(
      problem(
        await s.send('PUT', `${url}/approval`, {
          payload: { ...approval, effectiveFrom: '2027-05-01' },
        }),
      ),
    ).toEqual([409, 'already_approved']);
    const older = await s.candidate('Otras funciones.');
    expect(
      problem(await s.send('PUT', `/versions/${older}/approval`, { payload: approval })),
    ).toEqual([409, 'effective_from_not_after_current']);
  });

  it('dismisses a candidate, which can no longer be approved (CA8)', async () => {
    const s = await setup();
    await s.add();
    const versionId = await s.candidate('Funciones.');
    const url = `/versions/${versionId}`;

    const dismissed = await s.send('PUT', `${url}/dismissal`, { payload: { note: 'Mal leída' } });

    expect([dismissed.statusCode, dismissed.json()]).toEqual([
      200,
      { versionId, sourceCode: law.code },
    ]);
    expect(problem(await s.send('PUT', `${url}/approval`, { payload: approval }))).toEqual([
      409,
      'version_dismissed',
    ]);
    expect(s.logs.join('')).not.toContain('Mal leída');
  });

  it('answers 404 for an unknown version and 400 for a bad date, note or id', async () => {
    const s = await setup();
    const url = `/versions/${newId()}`;

    expect(problem(await s.send('GET', `${url}/comparison`))).toEqual([404, 'not_found']);
    expect(problem(await s.send('PUT', `${url}/approval`, { payload: approval }))).toEqual([
      404,
      'not_found',
    ]);
    expect(problem(await s.send('PUT', `${url}/dismissal`, { payload: { note: 'x' } }))).toEqual([
      404,
      'not_found',
    ]);
    for (const payload of [
      { ...approval, effectiveFrom: '2026-02-30' },
      { ...approval, note: ' ' },
    ]) {
      expect(problem(await s.send('PUT', `${url}/approval`, { payload }))).toEqual([
        400,
        'validation_failed',
      ]);
    }
    expect(problem(await s.send('GET', '/versions/no-existe/comparison'))).toEqual([
      400,
      'validation_failed',
    ]);
  });
});

describe('retirements', () => {
  it('retires an approved source once (CA9)', async () => {
    const s = await setup();
    await s.add();
    const url = `/sources/${law.code}/retirements`;
    const retire = (payload: object = retirement, key = newId()) =>
      s.send('POST', url, { key, payload });

    expect(problem(await retire())).toEqual([409, 'nothing_to_retire']);
    const versionId = await s.candidate('Funciones.');
    await s.send('PUT', `/versions/${versionId}/approval`, { payload: approval });
    expect(problem(await retire({ ...retirement, retiredFrom: approval.effectiveFrom }))).toEqual([
      409,
      'retired_from_not_after_current',
    ]);
    const key = newId();
    const retired = await retire(retirement, key);

    expect([retired.statusCode, retired.json()]).toEqual([
      201,
      { code: law.code, retiredFrom: retirement.retiredFrom },
    ]);
    expect((await retire(retirement, key)).statusCode).toBe(201);
    expect(problem(await retire({ ...retirement, retiredFrom: '2027-06-01' }))).toEqual([
      409,
      'already_retired',
    ]);
    expect(problem(await retire({ ...retirement, note: '' }))).toEqual([400, 'validation_failed']);
    expect(
      problem(
        await s.send('POST', '/sources/LEY-1-1900/retirements', {
          key: newId(),
          payload: retirement,
        }),
      ),
    ).toEqual([404, 'not_found']);
    expect(s.activity().filter((e) => e.action === 'regulations:source:retired')).toHaveLength(1);
  });
});

describe('reactivations', () => {
  it('brings a retired source back once, from after its retirement (CA13)', async () => {
    const s = await setup();
    await s.add();
    const url = `/sources/${law.code}/reactivations`;
    const reactivate = (payload: object = reactivation, key = newId()) =>
      s.send('POST', url, { key, payload });
    const versionId = await s.candidate('Funciones.');
    await s.send('PUT', `/versions/${versionId}/approval`, { payload: approval });

    expect(problem(await reactivate())).toEqual([409, 'not_retired']);
    await s.send('POST', `/sources/${law.code}/retirements`, { key: newId(), payload: retirement });
    expect(
      problem(await reactivate({ ...reactivation, effectiveFrom: retirement.retiredFrom })),
    ).toEqual([409, 'effective_from_not_after_current']);
    expect(problem(await reactivate({ ...reactivation, note: '' }))).toEqual([
      400,
      'validation_failed',
    ]);
    const key = newId();
    const reactivated = await reactivate(reactivation, key);

    expect([reactivated.statusCode, reactivated.json()]).toEqual([
      201,
      { code: law.code, effectiveFrom: reactivation.effectiveFrom },
    ]);
    expect((await reactivate(reactivation, key)).statusCode).toBe(201);
    expect(
      problem(await reactivate({ ...reactivation, effectiveFrom: '2027-04-01' }, key)),
    ).toEqual([422, 'idempotency_key_reused']);
    expect(
      problem(
        await s.send('POST', '/sources/LEY-1-1900/reactivations', {
          key: newId(),
          payload: reactivation,
        }),
      ),
    ).toEqual([404, 'not_found']);
    expect(s.activity().filter((e) => e.action === 'regulations:source:reactivated')).toHaveLength(
      1,
    );
  });
});
