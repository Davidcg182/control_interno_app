import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { addCorpusSource } from './add-corpus-source.ts';
import { requestIngestion } from './request-ingestion.ts';
import {
  createInMemoryRegulations,
  sha256Of,
  testGuide,
  testOperator,
  testSources,
} from './testing/index.ts';

const pdf = new TextEncoder().encode('%PDF-1.7 contenido de la guía');
const guideFile = { officialVersion: ' 5 ', sourceFile: 'Guia_V5.pdf', bytes: pdf };
const law = testSources.ley87.code;

async function setup() {
  const regulations = createInMemoryRegulations();
  for (const source of [testSources.ley87, testGuide]) {
    const added = await addCorpusSource(regulations.deps, {
      actor: testOperator,
      sourceId: newId(),
      ...source,
    });
    if (!added.ok) throw new Error(added.error);
  }
  return {
    regulations,
    request: (input: Partial<Parameters<typeof requestIngestion>[1]> = {}) =>
      requestIngestion(regulations.deps, {
        actor: testOperator,
        ingestionId: newId(),
        code: law,
        correlationId: 'req-0123456789',
        ...input,
      }),
  };
}

describe('requestIngestion', () => {
  it('starts an ingestion, records it and launches it without waiting (CA4, CA10)', async () => {
    const { regulations, request } = await setup();
    const ingestionId = newId();

    expect(await request({ ingestionId })).toEqual({ ok: true, value: { ingestionId } });

    expect(regulations.store.ingestions).toEqual([
      {
        id: ingestionId,
        entityId: testOperator.entityId,
        sourceId: regulations.store.sources[0]?.id,
        status: 'running',
        requestedBy: testOperator.userId,
        startedAt: '2026-12-09T15:00:00.000Z',
      },
    ]);
    expect(regulations.store.launched).toEqual([{ entityId: testOperator.entityId, ingestionId }]);
    expect(regulations.activityOf('regulations:ingestion:requested')).toEqual([
      {
        id: ingestionId,
        entityId: testOperator.entityId,
        recordedBy: testOperator.userId,
        origin: 'user',
        action: 'regulations:ingestion:requested',
        subject: { type: 'regulation_ingestion', id: ingestionId },
        correlationId: 'req-0123456789',
      },
    ]);
  });

  it('keeps the PDF of a guide before launching its ingestion (CA5)', async () => {
    const { regulations, request } = await setup();
    const rawObjectKey = `regulations/${testGuide.code}/${sha256Of(pdf)}.pdf`;

    expect((await request({ code: testGuide.code, file: guideFile })).ok).toBe(true);

    expect(regulations.store.objects.get(rawObjectKey)).toEqual(pdf);
    expect(regulations.store.ingestions[0]?.file).toEqual({
      officialVersion: '5',
      sourceFile: 'Guia_V5.pdf',
      rawObjectKey,
    });
    expect(regulations.store.launched).toHaveLength(1);
  });

  it('keeps the scope asked for, normalized; an empty one is the whole norm (CA7, CA8)', async () => {
    const { regulations, request } = await setup();

    await request({ articlePrefixes: ['12.', '5', '5'] });
    regulations.passMinutes(16);
    await request({ articlePrefixes: [] });

    expect(regulations.store.ingestions.map((i) => i.articlePrefixes)).toEqual([['5', '12'], []]);
  });

  it.each([
    ['invalid_article_prefix', { articlePrefixes: ['art. 5'] }],
    ['invalid_article_prefix', { code: testGuide.code, file: guideFile, articlePrefixes: ['5'] }],
    ['forbidden', { actor: { ...testOperator, capabilities: [] } }],
    ['source_not_found', { code: 'LEY-1-1900' }],
    ['source_needs_url', { file: guideFile }],
    ['source_needs_file', { code: testGuide.code }],
    [
      'not_a_pdf',
      { code: testGuide.code, file: { ...guideFile, bytes: new TextEncoder().encode('PK\u0003') } },
    ],
    [
      'invalid_official_version',
      { code: testGuide.code, file: { ...guideFile, officialVersion: ' ' } },
    ],
    ['invalid_source_file', { code: testGuide.code, file: { ...guideFile, sourceFile: '' } }],
    [
      'unsupported_file_extension',
      { code: testGuide.code, file: { ...guideFile, sourceFile: 'Guia.pdf.py' } },
    ],
  ] as const)('rejects %s without storing nor launching', async (error, input) => {
    const { regulations, request } = await setup();

    expect(await request(input)).toEqual({ ok: false, error });
    expect(regulations.store.objects.size).toBe(0);
    expect(regulations.store.ingestions).toEqual([]);
    expect(regulations.store.launched).toEqual([]);
  });

  it('refuses a second ingestion of the source while one is in progress (CA4)', async () => {
    const { regulations, request } = await setup();
    await request();
    regulations.passMinutes(14);

    expect(await request()).toEqual({ ok: false, error: 'ingestion_in_progress' });
    expect(regulations.store.ingestions).toHaveLength(1);
    expect(regulations.store.launched).toHaveLength(1);
    expect((await request({ code: testGuide.code, file: guideFile })).ok).toBe(true);
  });

  it('closes as interrupted an ingestion older than 15 minutes and starts another (CA6)', async () => {
    const { regulations, request } = await setup();
    await request();
    regulations.passMinutes(16);

    expect((await request()).ok).toBe(true);

    expect(regulations.store.ingestions).toMatchObject([
      { status: 'failed', failure: 'interrupted', finishedAt: '2026-12-09T15:16:00.000Z' },
      { status: 'running' },
    ]);
  });

  it('completes on a retry what a failed attempt left out, starting nothing twice', async () => {
    const { regulations, request } = await setup();
    const ingestionId = newId();
    regulations.activityLogFails();
    await expect(request({ ingestionId })).rejects.toThrow();
    expect(regulations.store.launched).toEqual([]);

    expect((await request({ ingestionId })).ok).toBe(true);

    expect(regulations.store.ingestions).toHaveLength(1);
    expect(regulations.store.launched).toHaveLength(1);
    expect(regulations.activityOf('regulations:ingestion:requested')).toHaveLength(1);
  });

  it('does not launch again an ingestion already finished', async () => {
    const { regulations, request } = await setup();
    const ingestionId = newId();
    await request({ ingestionId });
    await regulations.deps.ingestions.finish(testOperator.entityId, ingestionId, {
      status: 'failed',
      failure: 'fetch_timeout',
      finishedAt: '2026-12-09T15:01:00.000Z',
    });

    expect((await request({ ingestionId })).ok).toBe(true);
    expect(regulations.store.launched).toHaveLength(1);
  });
});
