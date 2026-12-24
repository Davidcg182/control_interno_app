import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { annulEntityDocumentEvent } from './annul-entity-document-event.ts';
import {
  createInMemoryRegulations,
  documentActions,
  type InMemoryRegulations,
  layoutBytes,
  plantHead,
  procedureLines,
  sha256Of,
  statuteLines,
  testDocuments,
  testOperator,
} from './testing/index.ts';

function setup() {
  const regulations = createInMemoryRegulations();
  const head = plantHead(regulations);
  return { regulations, head, ...documentActions(regulations, head) };
}

const newText = layoutBytes(procedureLines.slice(0, 2));

const storedNothing = ({ store }: InMemoryRegulations) => {
  expect(store.entityDocuments).toEqual([]);
  expect(store.entityVersions).toEqual([]);
  expect(store.entityChunks).toEqual([]);
  expect(store.objects.size).toBe(0);
  expect(store.activityEntries).toEqual([]);
};

describe('registerEntityDocument', () => {
  it('stores the document, its version, the raw copy and its sections with vectors (CA8)', async () => {
    const { regulations, head, register } = setup();
    const bytes = layoutBytes(procedureLines);
    const versionId = newId();

    const result = await register({ versionId, bytes, correlationId: 'req-0123456789' });

    expect(result).toEqual({
      ok: true,
      value: { status: 'created', versionId, pageCount: 2, sectionCount: 4 },
    });
    const { entityId } = head;
    const rawSha256 = sha256Of(bytes);
    const rawObjectKey = `entity-documents/${entityId}/PR-EM-01/${rawSha256}.pdf`;
    expect(regulations.store.entityDocuments).toEqual([
      {
        id: expect.any(String) as unknown,
        entityId,
        code: 'PR-EM-01',
        title: 'Procedimiento para las Auditorías Internas',
        kind: 'procedure',
      },
    ]);
    expect(regulations.store.entityVersions).toEqual([
      expect.objectContaining({
        id: versionId,
        entityId,
        documentCode: 'PR-EM-01',
        officialVersion: '09',
        effectiveFrom: '2024-09-09',
        rawSha256,
        rawObjectKey,
        sourceFile: testDocuments.procedure.sourceFile,
        pageCount: 2,
        registeredBy: head.displayName,
        registeredByUserId: head.userId,
      }),
    ]);
    expect(regulations.store.objects.get(rawObjectKey)).toEqual(bytes);
    expect(
      regulations.store.entityChunks.map((c) => [c.locator.path, c.embedding !== null]),
    ).toEqual([
      ['1. OBJETIVO', true],
      ['5. CONTENIDO', true],
      ['5. CONTENIDO › Actividad 8 «Realizar la Reunión de Cierre»', true],
      ['5. CONTENIDO › Actividad 9 «Elaborar el Informe»', true],
    ]);
    expect(regulations.store.activityEntries).toEqual([
      {
        id: versionId,
        entityId,
        recordedBy: head.userId,
        origin: 'user',
        action: 'regulations:document:registered',
        subject: { type: 'entity_document_version', id: versionId },
        correlationId: 'req-0123456789',
      },
    ]);
  });

  it('is only for who may register documents (CA1)', async () => {
    const { regulations, head, register } = setup();
    const auditor = { ...head, capabilities: ['regulations:access'] };

    for (const actor of [testOperator, auditor]) {
      expect(await register({ actor })).toEqual({ ok: false, error: 'forbidden' });
    }
    storedNothing(regulations);
  });

  it('answers unchanged for the text that already governs, calling no model', async () => {
    const { regulations, register, planted } = setup();
    const versionId = await planted();
    const calls = regulations.store.embeddingCalls;

    expect(await register({ effectiveFrom: '2025-01-01' })).toEqual({
      ok: true,
      value: { status: 'unchanged', versionId, pageCount: 2, sectionCount: 4 },
    });
    expect(regulations.store.entityVersions).toHaveLength(1);
    expect(regulations.store.embeddingCalls).toBe(calls);
    expect(regulations.store.activityEntries).toHaveLength(1);
  });

  it('registers the same PDF again once retired or replaced (CA9)', async () => {
    const { regulations, register, planted, retire } = setup();
    await planted();
    await retire({ retiredFrom: '2025-01-01' });

    expect(await register({ effectiveFrom: '2025-01-01' })).toEqual({
      ok: false,
      error: 'effective_from_not_after_current',
    });
    await planted({ effectiveFrom: '2025-02-01' });
    await planted({ effectiveFrom: '2025-03-01', bytes: newText });
    await planted({ effectiveFrom: '2025-04-01' });

    expect(regulations.store.entityVersions).toHaveLength(4);
    expect(regulations.store.objects.size).toBe(2);
  });

  it('takes the date and the text of an annulled version again (CA9)', async () => {
    const { regulations, head, planted } = setup();
    const id = await planted();
    await annulEntityDocumentEvent(regulations.deps, {
      actor: head,
      event: { type: 'version', id },
      note: 'Error',
    });

    expect(await planted()).not.toBe(id);
  });

  it('rejects a new version effective on or before the current one', async () => {
    const { regulations, register, planted } = setup();
    await planted();

    expect(await register({ bytes: newText })).toEqual({
      ok: false,
      error: 'effective_from_not_after_current',
    });
    expect(regulations.store.entityVersions).toHaveLength(1);
  });

  it('cuts a statute by its numerals and keeps a document per entity (CA3)', async () => {
    const { regulations, planted } = setup();
    const statute = { ...testDocuments.statute, bytes: layoutBytes(statuteLines) };

    await planted(statute);
    await planted({ ...statute, actor: plantHead(regulations) });

    expect(new Set(regulations.store.entityDocuments.map((d) => d.entityId)).size).toBe(2);
    expect(new Set(regulations.store.entityChunks.map((c) => c.locator.path))).toEqual(
      new Set(['INTRODUCCIÓN', '2. OBJETIVOS › 2.1. Objetivo del Estatuto']),
    );
  });

  it.each(['encrypted', 'busy', 'not_a_pdf'] as const)(
    'rejects a file the reader refuses as %s, before storing anything (CA13)',
    async (failure) => {
      const { regulations, register } = setup();
      regulations.readerFails(failure);

      expect(await register()).toEqual({ ok: false, error: 'read_failed', failure });
      storedNothing(regulations);
    },
  );

  it.each([
    [{ code: 'pr-em-01' }, 'invalid_code'],
    [{ code: 'LEY-87-1993' }, 'invalid_code'],
    [{ code: 'GUIA-AUD-DAFP' }, 'invalid_code'],
    [{ kind: 'manual' }, 'invalid_kind'],
    [{ title: ' ' }, 'invalid_title'],
    [{ officialVersion: '' }, 'invalid_official_version'],
    [{ effectiveFrom: '2024-02-30' }, 'invalid_effective_date'],
    [{ note: '' }, 'invalid_note'],
    [{ sourceFile: '' }, 'invalid_source_file'],
    [{ sourceFile: 'PR-EM-01.docx' }, 'unsupported_file_extension'],
    [{ sourceFile: 'PR-EM-01.pdf.exe' }, 'unsupported_file_extension'],
  ] as const)('rejects %o with %s before reading the file', async (input, error) => {
    const { regulations, register } = setup();
    regulations.readerFails('unreadable');

    expect(await register(input)).toEqual({ ok: false, error });
    storedNothing(regulations);
  });

  it('rejects the same code with another title or kind instead of overwriting it', async () => {
    const { register, planted } = setup();
    await planted();

    expect(await register({ title: 'Otro título', bytes: newText })).toEqual({
      ok: false,
      error: 'document_conflict',
    });
  });

  it('rejects a document without any section to search', async () => {
    const { regulations, register } = setup();
    const untitled = procedureLines.slice(1, 2);

    expect(await register({ bytes: layoutBytes(untitled) })).toEqual({
      ok: false,
      error: 'no_sections',
    });
    storedNothing(regulations);
  });

  it('fails closed when the model does not answer, storing nothing', async () => {
    const { regulations, register } = setup();
    regulations.embedderFails();

    expect(await register()).toEqual({ ok: false, error: 'embedding_unavailable' });
    storedNothing(regulations);
  });

  it('tells the spent quota of the day from a model that does not answer', async () => {
    const { regulations, register } = setup();
    regulations.embedderFails('embedding_quota_exhausted');

    expect(await register()).toEqual({ ok: false, error: 'embedding_quota_exhausted' });
    storedNothing(regulations);
  });

  it('sends the model only the sections the entity never had', async () => {
    const { regulations, planted } = setup();
    await planted();
    const { store } = regulations;
    const vectorOf = (path: string) =>
      store.entityChunks.filter((c) => c.locator.path === path).map((c) => c.embedding);
    store.embeddedTexts.length = 0;
    const [title, , ...rest] = procedureLines;
    const objective = { ...procedureLines[1], text: 'Definir el alcance de las auditorías.' };
    const changed = layoutBytes([title, objective, ...rest] as typeof procedureLines);

    await planted({ officialVersion: '10', effectiveFrom: '2025-01-01', bytes: changed });

    expect(store.embeddedTexts).toEqual([expect.stringContaining('Definir el alcance')]);
    const [before, after] = vectorOf('5. CONTENIDO › Actividad 9 «Elaborar el Informe»');
    expect(after).toEqual(before);
  });

  it('calls no model for the PDF it already had, retired or annulled', async () => {
    const { regulations, planted, retire } = setup();
    await planted();
    await retire({ retiredFrom: '2025-01-01' });
    regulations.embedderFails();

    await planted({ effectiveFrom: '2025-02-01' });

    expect(regulations.store.embeddingCalls).toBe(1);
  });

  it('never takes the vectors of another entity', async () => {
    const { regulations, planted } = setup();
    await planted();

    await planted({ actor: plantHead(regulations) });

    expect(regulations.store.embeddingCalls).toBe(2);
  });

  it('stops when its time runs out, reading or waiting for the model, storing nothing', async () => {
    const { regulations, register } = setup();
    expect(await register({ signal: AbortSignal.abort() })).toEqual({
      ok: false,
      error: 'time_limit_exceeded',
    });
    expect(regulations.store.embeddingCalls).toBe(0);

    const limit = new AbortController();
    regulations.duringEmbedding((signal) => {
      limit.abort();
      expect(signal?.aborted).toBe(true);
      return Promise.resolve();
    });
    expect(await register({ signal: limit.signal })).toEqual({
      ok: false,
      error: 'time_limit_exceeded',
    });
    storedNothing(regulations);
  });

  it('answers a retry with what it stored and completes the missing entry (CA11)', async () => {
    const { regulations, register } = setup();
    const versionId = newId();
    regulations.activityLogFails();
    await expect(register({ versionId })).rejects.toThrow('activity log down');
    const calls = regulations.store.embeddingCalls;

    const retry = await register({ versionId });
    await register({ versionId });

    expect(retry).toEqual({
      ok: true,
      value: { status: 'created', versionId, pageCount: 2, sectionCount: 4 },
    });
    expect(regulations.store.embeddingCalls).toBe(calls);
    expect(regulations.store.entityVersions).toHaveLength(1);
    expect(regulations.store.activityEntries).toHaveLength(1);
  });

  it('lets one of two heads in when both register at once (CA11)', async () => {
    const { regulations, register, planted } = setup();
    regulations.duringEmbedding(async () => {
      regulations.duringEmbedding(() => Promise.resolve());
      await planted({ bytes: newText });
    });

    expect(await register()).toEqual({ ok: false, error: 'effective_from_not_after_current' });
    expect(regulations.store.entityDocuments).toHaveLength(1);
    expect(regulations.store.entityVersions).toHaveLength(1);
  });
});
