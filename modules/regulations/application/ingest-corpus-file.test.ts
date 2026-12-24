import { describe, expect, it } from 'vitest';
import { newId } from '@app/kernel/id';
import { addCorpusSource } from './add-corpus-source.ts';
import { ingestCorpusFile } from './ingest-corpus-file.ts';
import {
  createInMemoryRegulations,
  guideFindingsSection,
  guideLines,
  layoutBytes,
  testGuide,
  testGuideFile,
  testOperator,
  testSources,
} from './testing/index.ts';

async function setup() {
  const regulations = createInMemoryRegulations();
  for (const source of [testGuide, testSources.ley87]) {
    const added = await addCorpusSource(regulations.deps, {
      actor: testOperator,
      sourceId: newId(),
      ...source,
    });
    if (!added.ok) throw new Error(added.error);
  }
  const bytes = layoutBytes(guideLines, 114);
  const ingest = (input: Partial<Parameters<typeof ingestCorpusFile>[1]> = {}) =>
    ingestCorpusFile(regulations.deps, {
      code: testGuide.code,
      ...testGuideFile,
      bytes,
      ...input,
    });
  return { regulations, bytes, ingest };
}

const storedNothing = (regulations: ReturnType<typeof createInMemoryRegulations>) => {
  expect(regulations.store.versions).toEqual([]);
  expect(regulations.store.chunks).toEqual([]);
  expect(regulations.store.objects.size).toBe(0);
};

describe('ingestCorpusFile', () => {
  it('stores a candidate version from the PDF, with its sections, vectors and the original copy', async () => {
    const { regulations, bytes, ingest } = await setup();

    const result = await ingest();

    if (!result.ok) throw new Error(result.error);
    expect(result.value).toEqual({
      status: 'created',
      versionId: expect.any(String) as unknown,
      pageCount: 114,
      chunkCount: 5,
      indexableCount: 3,
    });
    const [version] = regulations.store.versions;
    const rawSha256 = regulations.sha256Of(bytes);
    expect(version).toMatchObject({
      id: result.value.versionId,
      sourceCode: 'GUIA-AUD-DAFP',
      officialVersion: '5',
      sourceFile: testGuideFile.sourceFile,
      pageCount: 114,
      articleCount: 0,
      rawSha256,
      rawObjectKey: `regulations/GUIA-AUD-DAFP/${rawSha256}.pdf`,
      retrievedAt: regulations.now().toISOString(),
    });
    expect(regulations.store.objects.get(version?.rawObjectKey ?? '')).toEqual(bytes);
    expect(
      regulations.store.chunks.map((c) => [c.locator, c.indexable, c.embedding !== null]),
    ).toEqual([
      [{ kind: 'document_section', path: 'Portada y contenido', pages: [1] }, false, false],
      [{ kind: 'document_section', path: 'Introducción', pages: [2] }, true, true],
      [{ kind: 'document_section', path: guideFindingsSection, pages: [3] }, true, true],
      [
        {
          kind: 'document_section',
          path: `${guideFindingsSection} › Tabla 25. Características mínimas del informe ejecutivo`,
          pages: [4],
        },
        true,
        true,
      ],
      [{ kind: 'document_section', path: 'Anexos y referencias', pages: [5] }, false, false],
    ]);
    expect(regulations.store.chunks[1]?.heading).toBe(`${testGuide.title} — Introducción`);
    expect(regulations.store.approvals).toEqual([]);
  });

  it('answers unchanged for another export of the same text, calling no model and storing nothing', async () => {
    const { regulations, ingest } = await setup();
    const first = await ingest();
    const calls = regulations.store.embeddingCalls;

    const again = await ingest({ bytes: layoutBytes(guideLines, 115) });

    if (!first.ok) throw new Error(first.error);
    expect(again).toEqual({
      ok: true,
      value: { status: 'unchanged', versionId: first.value.versionId },
    });
    expect(regulations.store.embeddingCalls).toBe(calls);
    expect(regulations.store.versions).toHaveLength(1);
    expect(regulations.store.objects.size).toBe(1);
  });

  it('asks the model only for the sections that changed since the last edition (CA11)', async () => {
    const { regulations, ingest } = await setup();
    await ingest();
    regulations.store.embeddedTexts.length = 0;
    const edited = guideLines.map((line) =>
      line.text.startsWith('La auditoría interna agrega')
        ? { ...line, text: 'La auditoría interna protege el valor público.' }
        : line,
    );

    const second = await ingest({ officialVersion: '6', bytes: layoutBytes(edited, 114) });

    expect(second).toMatchObject({ ok: true, value: { status: 'created', indexableCount: 3 } });
    expect(regulations.store.embeddedTexts).toEqual([
      'La auditoría interna protege el valor público.',
    ]);
    const { chunks, versions } = regulations.store;
    const [first, last] = versions.map((v) => chunks.filter((c) => c.versionId === v.id));
    expect(last?.[2]?.embedding).toEqual(first?.[2]?.embedding);
  });

  it.each([
    ['an unknown source', { code: 'GUIA-OTRA' }, 'source_not_found'],
    ['a law, which comes from its URL', { code: testSources.ley87.code }, 'source_needs_url'],
    ['an empty official version', { officialVersion: '  ' }, 'invalid_official_version'],
    [
      'an official version too long',
      { officialVersion: 'v'.repeat(11) },
      'invalid_official_version',
    ],
    ['an empty file name', { sourceFile: '' }, 'invalid_source_file'],
    ['a layout without body', { bytes: layoutBytes(guideLines.slice(0, 2)) }, 'no_sections'],
  ] as const)('rejects %s, storing nothing', async (_case, input, error) => {
    const { regulations, ingest } = await setup();

    expect(await ingest(input)).toEqual({ ok: false, error });
    storedNothing(regulations);
  });

  it('rejects a file the reader refuses, with its reason, storing nothing', async () => {
    const { regulations, ingest } = await setup();
    regulations.readerFails('no_text');

    expect(await ingest()).toEqual({ ok: false, error: 'read_failed', failure: 'no_text' });
    storedNothing(regulations);
  });

  it('fails closed when the model does not answer: neither copy nor version is stored', async () => {
    const { regulations, ingest } = await setup();
    regulations.embedderFails();

    expect(await ingest()).toEqual({ ok: false, error: 'embedding_unavailable' });
    storedNothing(regulations);
  });
});
