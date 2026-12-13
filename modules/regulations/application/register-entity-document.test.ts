import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { registerEntityDocument } from './register-entity-document.ts';
import {
  createInMemoryRegulations,
  layoutBytes,
  procedureLines,
  sha256Of,
  statuteLines,
  testDocuments,
} from './testing/index.ts';

function setup() {
  const regulations = createInMemoryRegulations();
  const entityId = newId();
  const register = (input: Partial<Parameters<typeof registerEntityDocument>[1]> = {}) =>
    registerEntityDocument(regulations.deps, {
      entityId,
      ...testDocuments.procedure,
      bytes: layoutBytes(procedureLines),
      ...input,
    });
  return { regulations, entityId, register };
}

const storedNothing = (regulations: ReturnType<typeof createInMemoryRegulations>) => {
  expect(regulations.store.entityDocuments).toEqual([]);
  expect(regulations.store.entityVersions).toEqual([]);
  expect(regulations.store.entityChunks).toEqual([]);
  expect(regulations.store.objects.size).toBe(0);
};

describe('registerEntityDocument', () => {
  it('stores the document, its version, the raw copy and its sections with vectors (CA3)', async () => {
    const { regulations, entityId, register } = setup();
    const bytes = layoutBytes(procedureLines);

    const result = await register({ bytes, registeredBy: '  Operador  ' });

    expect(result).toMatchObject({
      ok: true,
      value: { status: 'created', chunkCount: 4, indexableCount: 4, pageCount: 2 },
    });
    const rawSha256 = sha256Of(bytes);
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
        entityId,
        documentCode: 'PR-EM-01',
        officialVersion: '09',
        effectiveFrom: '2024-09-09',
        rawSha256,
        rawObjectKey: `entity-documents/${entityId}/PR-EM-01/${rawSha256}.pdf`,
        sourceFile: testDocuments.procedure.sourceFile,
        pageCount: 2,
        registeredBy: 'Operador',
      }),
    ]);
    expect(
      regulations.store.objects.get(`entity-documents/${entityId}/PR-EM-01/${rawSha256}.pdf`),
    ).toEqual(bytes);
    expect(
      regulations.store.entityChunks.map((c) => [c.locator.path, c.embedding !== null]),
    ).toEqual([
      ['1. OBJETIVO', true],
      ['5. CONTENIDO', true],
      ['5. CONTENIDO › Actividad 8 «Realizar la Reunión de Cierre»', true],
      ['5. CONTENIDO › Actividad 9 «Elaborar el Informe»', true],
    ]);
  });

  it('answers unchanged for the same file, storing nothing new and calling no model (CA3)', async () => {
    const { regulations, register } = setup();
    const first = await register();
    const calls = regulations.store.embeddingCalls;

    const again = await register({ effectiveFrom: '2025-01-01' });

    expect(again).toEqual({
      ok: true,
      value: { status: 'unchanged', versionId: first.ok ? first.value.versionId : '' },
    });
    expect(regulations.store.entityVersions).toHaveLength(1);
    expect(regulations.store.embeddingCalls).toBe(calls);
  });

  it('rejects a new version effective on or before the current one (CA3)', async () => {
    const { regulations, register } = setup();
    await register();

    const result = await register({
      bytes: layoutBytes(procedureLines.slice(0, 2)),
      effectiveFrom: '2024-09-09',
    });

    expect(result).toEqual({ ok: false, error: 'effective_from_not_after_current' });
    expect(regulations.store.entityVersions).toHaveLength(1);
  });

  it('cuts a statute by its numerals and keeps an entity document per entity', async () => {
    const { regulations, register } = setup();
    const otherEntity = newId();

    const statute = await register({ ...testDocuments.statute, bytes: layoutBytes(statuteLines) });
    const sameCodeElsewhere = await registerEntityDocument(regulations.deps, {
      entityId: otherEntity,
      ...testDocuments.statute,
      bytes: layoutBytes(statuteLines),
    });

    expect(statute.ok && sameCodeElsewhere.ok).toBe(true);
    expect(regulations.store.entityDocuments.map((d) => d.entityId)).toHaveLength(2);
    expect(new Set(regulations.store.entityChunks.map((c) => c.locator.path))).toEqual(
      new Set(['INTRODUCCIÓN', '2. OBJETIVOS › 2.1. Objetivo del Estatuto']),
    );
  });

  it('rejects a file the reader refuses, with its reason, before storing anything (CA2)', async () => {
    const { regulations, register } = setup();
    regulations.readerFails('encrypted');

    expect(await register()).toEqual({ ok: false, error: 'read_failed', failure: 'encrypted' });
    storedNothing(regulations);
  });

  it.each([
    [{ code: 'pr-em-01' }, 'invalid_code'],
    [{ code: 'LEY-87-1993' }, 'invalid_code'],
    [{ kind: 'manual' }, 'invalid_kind'],
    [{ title: ' ' }, 'invalid_title'],
    [{ officialVersion: '' }, 'invalid_official_version'],
    [{ effectiveFrom: '2024-02-30' }, 'invalid_effective_date'],
    [{ note: '' }, 'invalid_note'],
    [{ entityId: 'not-a-uuid' }, 'invalid_entity'],
  ] as const)('rejects %o with %s, storing nothing', async (input, error) => {
    const { regulations, register } = setup();

    expect(await register(input)).toEqual({ ok: false, error });
    storedNothing(regulations);
  });

  it('rejects the same code with another title or kind instead of overwriting it', async () => {
    const { register } = setup();
    await register();

    expect(
      await register({ title: 'Otro título', bytes: layoutBytes(procedureLines.slice(0, 2)) }),
    ).toEqual({
      ok: false,
      error: 'document_conflict',
    });
  });

  it('rejects a document without any section to search', async () => {
    const { regulations, register } = setup();
    const untitled = [
      {
        page: 1,
        top: 100,
        x0: 57,
        text: 'Texto sin numerales',
        bold: null,
        column: 'main' as const,
      },
    ];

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

  it('rejects a code shaped like a national guide', async () => {
    const { regulations, register } = setup();

    expect(await register({ code: 'GUIA-AUD-DAFP' })).toEqual({ ok: false, error: 'invalid_code' });
    expect(regulations.store.entityDocuments).toEqual([]);
  });
});
