import { describe, expect, it } from 'vitest';
import { annulEntityDocumentEvent } from './annul-entity-document-event.ts';
import { listEntityDocuments } from './list-entity-documents.ts';
import {
  createInMemoryRegulations,
  documentActions,
  layoutBytes,
  plantHead,
  procedureLines,
  testDocuments,
} from './testing/index.ts';

function setup(today = '2026-12-09') {
  const regulations = createInMemoryRegulations();
  const head = plantHead(regulations);
  return {
    regulations,
    head,
    ...documentActions(regulations, head),
    list: async (actor = head) => {
      const listed = await listEntityDocuments(
        { ...regulations.deps, today: () => today },
        { actor },
      );
      if (!listed.ok) throw new Error(listed.error);
      return listed.value;
    },
  };
}

describe('listEntityDocuments', () => {
  it('gives each document with its state today and its events, the newest first', async () => {
    const { regulations, head, planted, retire, list } = setup();
    const first = await planted();
    const wrong = await planted({
      bytes: layoutBytes(procedureLines.slice(0, 2)),
      effectiveFrom: '2025-01-01',
      officialVersion: '10',
    });
    await annulEntityDocumentEvent(regulations.deps, {
      actor: head,
      event: { type: 'version', id: wrong },
      note: 'Archivo equivocado',
    });
    await retire({ retiredFrom: '2027-01-01' });

    expect(await list()).toEqual([
      {
        code: 'PR-EM-01',
        title: testDocuments.procedure.title,
        kind: 'procedure',
        status: 'effective',
        retirable: false,
        events: [
          {
            type: 'retirement',
            id: expect.any(String) as unknown,
            date: '2027-01-01',
            signedBy: head.displayName,
            note: 'Reemplazado por otro procedimiento',
            annullable: true,
            annulment: null,
          },
          {
            type: 'version',
            id: wrong,
            date: '2025-01-01',
            officialVersion: '10',
            sourceFile: testDocuments.procedure.sourceFile,
            pageCount: 2,
            sectionCount: 1,
            effective: false,
            signedBy: head.displayName,
            note: 'Carga inicial',
            annullable: false,
            annulment: { annulledBy: head.displayName, note: 'Archivo equivocado' },
          },
          expect.objectContaining({
            type: 'version',
            id: first,
            effective: true,
            annullable: false,
            annulment: null,
          }) as unknown,
        ],
      },
    ]);
  });

  it.each([
    ['2024-09-08', 'scheduled'],
    ['2024-09-09', 'effective'],
    ['2026-12-15', 'retired'],
  ])('on %s the document is %s', async (today, status) => {
    const { planted, retire, list } = setup(today);
    await planted();
    await retire();

    expect((await list())[0]?.status).toBe(status);
  });

  it('gives none to a document whose only version was annulled, and can retire a live one', async () => {
    const { regulations, head, planted, list } = setup();
    const id = await planted();
    expect((await list())[0]).toMatchObject({ status: 'effective', retirable: true });

    await annulEntityDocumentEvent(regulations.deps, {
      actor: head,
      event: { type: 'version', id },
      note: 'Error',
    });

    expect((await list())[0]).toMatchObject({ status: 'none', retirable: false });
  });

  it('gives nothing of another entity (CA3) nor to who may not read documents (CA1)', async () => {
    const { regulations, head, planted, list } = setup();
    await planted();

    expect(await list(plantHead(regulations))).toEqual([]);
    expect(
      await listEntityDocuments(
        { ...regulations.deps, today: () => '2026-12-09' },
        { actor: { ...head, capabilities: ['regulations:access'] } },
      ),
    ).toEqual({ ok: false, error: 'forbidden' });
  });
});
