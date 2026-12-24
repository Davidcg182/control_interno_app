import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { addCorpusSource } from './add-corpus-source.ts';
import { requestIngestion } from './request-ingestion.ts';
import { runIngestion } from './run-ingestion.ts';
import {
  createInMemoryRegulations,
  guideLines,
  regulationText,
  testGuide,
  testOperator,
  testSources,
} from './testing/index.ts';

const { url, code: law } = testSources.ley87;
const text = regulationText({ '12': ['Funciones del auditor.'] });
const { entityId } = testOperator;

type Regulations = ReturnType<typeof createInMemoryRegulations>;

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
  regulations.serve(url, text);
  const request = async (
    input: Partial<Parameters<typeof requestIngestion>[1]> = {},
  ): Promise<string> => {
    const requested = await requestIngestion(regulations.deps, {
      actor: testOperator,
      ingestionId: newId(),
      code: law,
      ...input,
    });
    if (!requested.ok) throw new Error(requested.error);
    return requested.value.ingestionId;
  };
  return {
    regulations,
    request,
    run: (ingestionId: string) => runIngestion(regulations.deps, { entityId, ingestionId }),
    ingestion: (id: string) => regulations.store.ingestions.find((i) => i.id === id),
  };
}

// The layout reader of the fake reads JSON after the PDF signature.
const guideFile = {
  officialVersion: '5',
  sourceFile: 'Guia_V5.pdf',
  bytes: new TextEncoder().encode(`%PDF-${JSON.stringify({ lines: guideLines, pageCount: 114 })}`),
};

describe('runIngestion', () => {
  it('leaves the new candidate and closes the ingestion with it (CA4)', async () => {
    const { regulations, request, run, ingestion } = await setup();
    const id = await request();
    regulations.passMinutes(3);

    await run(id);

    expect(ingestion(id)).toMatchObject({
      status: 'created',
      versionId: regulations.store.versions[0]?.id,
      finishedAt: '2026-12-09T15:03:00.000Z',
    });
  });

  it('loads the scope asked for, and says which articles the norm lacks (CA8, CA9)', async () => {
    const { regulations, request, run, ingestion } = await setup();
    regulations.serve(url, regulationText({ '5': ['Campo.'], '12': ['Funciones.'] }));
    await run(await request({ articlePrefixes: ['5'] }));
    expect(regulations.store.versions[0]?.articlePrefixes).toEqual(['5']);

    const id = await request({ articlePrefixes: ['5', '99'] });
    await run(id);

    expect(ingestion(id)).toMatchObject({
      status: 'failed',
      failure: 'no_articles_in_scope',
      missingArticles: ['99'],
    });
  });

  it('closes as unchanged when the text is the same', async () => {
    const { regulations, request, run, ingestion } = await setup();
    await run(await request());

    const second = await request();
    await run(second);

    expect(ingestion(second)).toMatchObject({
      status: 'unchanged',
      versionId: regulations.store.versions[0]?.id,
    });
    expect(regulations.store.versions).toHaveLength(1);
  });

  it('loads a guide from the copy of its PDF (CA5)', async () => {
    const { regulations, request, run, ingestion } = await setup();
    const id = await request({ code: testGuide.code, file: guideFile });

    await run(id);

    expect(ingestion(id)?.status).toBe('created');
    expect(regulations.store.versions).toMatchObject([
      { officialVersion: '5', sourceFile: 'Guia_V5.pdf', pageCount: 114 },
    ]);
  });

  it.each([
    [
      'fetch_timeout',
      (r: Regulations) => {
        r.fetchFails(url, 'timeout');
      },
    ],
    [
      'parse_no_articles',
      (r: Regulations) => {
        r.parserFails('no_articles');
      },
    ],
    [
      'no_articles_in_scope',
      (r: Regulations) => {
        r.serve(url, regulationText({}));
      },
    ],
    [
      'embedding_unavailable',
      (r: Regulations) => {
        r.embedderFails();
      },
    ],
    [
      'embedding_quota_exhausted',
      (r: Regulations) => {
        r.embedderFails('embedding_quota_exhausted');
      },
    ],
  ] as const)('closes as failed with its reason: %s (CA6)', async (failure, prepare) => {
    const { regulations, request, run, ingestion } = await setup();
    prepare(regulations);
    const id = await request();

    await run(id);

    expect(ingestion(id)).toMatchObject({ status: 'failed', failure });
    expect(regulations.store.versions).toEqual([]);
    expect(regulations.store.objects.size).toBe(0);
  });

  it('closes as failed with the reason of a PDF that cannot be read (CA6)', async () => {
    const { regulations, request, run, ingestion } = await setup();
    regulations.readerFails('encrypted');
    const id = await request({ code: testGuide.code, file: guideFile });

    await run(id);

    expect(ingestion(id)).toMatchObject({ status: 'failed', failure: 'read_encrypted' });
  });

  it('closes as unexpected and lets the error reach the log', async () => {
    const { regulations, request, run, ingestion } = await setup();
    regulations.duringEmbedding(() => Promise.reject(new Error('boom')));
    const id = await request();

    await expect(run(id)).rejects.toThrow('boom');

    expect(ingestion(id)).toMatchObject({ status: 'failed', failure: 'unexpected' });
  });

  it('does nothing with an ingestion already closed or unknown', async () => {
    const { regulations, request, run, ingestion } = await setup();
    const id = await request();
    await regulations.deps.ingestions.finish(entityId, id, {
      status: 'failed',
      failure: 'interrupted',
      finishedAt: '2026-12-09T15:01:00.000Z',
    });

    await run(id);
    await run(newId());

    expect(ingestion(id)?.failure).toBe('interrupted');
    expect(regulations.store.embeddingCalls).toBe(0);
  });

  it('stops at 10 minutes from its start, storing neither version nor copy (CA6)', async () => {
    const { regulations, request, run, ingestion } = await setup();
    const id = await request();
    regulations.passMinutes(10 - 0.001);
    regulations.duringEmbedding(
      (signal) =>
        new Promise((resolve) => {
          signal?.addEventListener('abort', () => {
            resolve();
          });
        }),
    );

    await run(id);

    expect(ingestion(id)).toMatchObject({ status: 'failed', failure: 'time_limit_exceeded' });
    expect(regulations.store.versions).toEqual([]);
    expect(regulations.store.objects.size).toBe(0);
  });

  it('is already out of time when it starts after the limit', async () => {
    const { regulations, request, run, ingestion } = await setup();
    const id = await request();
    regulations.passMinutes(11);

    await run(id);

    expect(ingestion(id)).toMatchObject({ failure: 'time_limit_exceeded' });
    expect(regulations.store.versions).toEqual([]);
  });

  it('answers the version stored by whoever saved the same text first', async () => {
    const { regulations, request, run, ingestion } = await setup();
    const id = await request();
    const { corpus } = regulations.deps;
    const saveVersion = corpus.saveVersion.bind(corpus);
    const winner = newId();
    corpus.saveVersion = async (version, chunks, model) => {
      await saveVersion({ ...version, id: winner }, [], model);
      return saveVersion(version, chunks, model);
    };

    await run(id);

    expect(ingestion(id)).toMatchObject({ status: 'unchanged', versionId: winner });
  });
});
