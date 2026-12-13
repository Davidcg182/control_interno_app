import { createHash } from 'node:crypto';
import { makePdf, type PdfLineSpec, text } from '@app/documents/testing/pdf';
import { describe, expect, it } from 'vitest';
import type { LayoutLine } from '../application/index.ts';
import { createPdfjsDocumentLayoutReader } from './pdfjs-document-layout-reader.ts';

const reader = createPdfjsDocumentLayoutReader();

// The page frame of the PR-EM: the same header and footer on every page, the page number apart.
const frame = (page: number): PdfLineSpec[] => [
  text(60, 30, 'PR-EM-77 Procedimiento de prueba', { bold: true }),
  text(60, 45, 'Versión 03 Fecha 01/02/2024'),
  text(260, 760, `Página ${String(page)} de 2`),
];

// The header row of the activity table in small type, as in the PR-EM, its record title on three
// lines. At 11 pt "RESPONSABLE" would reach the record column and pdf.js would join both runs.
const tableHeader = (top: number): PdfLineSpec[] => [
  { x: 60, top, size: 8, runs: [{ text: 'ACTIVIDAD', bold: true }] },
  { x: 380, top, size: 8, runs: [{ text: 'RESPONSABLE', bold: true }] },
  { x: 470, top, size: 8, runs: [{ text: 'REGISTRO /', bold: true }] },
  { x: 470, top: top + 9, size: 8, runs: [{ text: 'INFORMACIÓN', bold: true }] },
  { x: 470, top: top + 18, size: 8, runs: [{ text: 'DOCUMENTADA', bold: true }] },
];

const row = (top: number, activity: string, responsible: string, record: string): PdfLineSpec[] => [
  { x: 60, top, runs: [{ text: activity }] },
  { x: 384, top, runs: [{ text: responsible }] },
  { x: 474, top, runs: [{ text: record }] },
];

const linesOf = async (bytes: Uint8Array) => {
  const result = await reader.read(bytes);
  if (!result.ok) throw new Error(result.error);
  return result.value.lines.map((l: LayoutLine) => [l.page, l.column, l.text, l.bold]);
};

describe('pdf.js document layout reader', () => {
  it('assigns the columns of the activity table by the position of its header (S2)', async () => {
    const pdf = await makePdf([
      {
        lines: [
          ...frame(1),
          text(60, 90, '5. CONTENIDO', { bold: true }),
          ...tableHeader(110),
          ...row(160, '1. Planear la auditoría.', 'Jefe de Control', 'FO-EM-05'),
          text(60, 180, 'Revisar el plan con el equipo.'),
        ],
      },
      {
        lines: [
          ...frame(2),
          ...tableHeader(70),
          ...row(120, '2. Ejecutar la auditoría.', 'Auditor', 'FO-EM-06'),
          text(
            60,
            200,
            'Texto corrido después de la tabla que ocupa todo el ancho de la página, cruzando el borde.',
          ),
          text(400, 220, 'Margen derecho fuera de la tabla'),
        ],
      },
    ]);

    expect(await linesOf(pdf)).toEqual([
      [1, 'main', '5. CONTENIDO', '5. CONTENIDO'],
      [1, 'main', '1. Planear la auditoría.', null],
      [1, 'responsible', 'Jefe de Control', null],
      [1, 'record', 'FO-EM-05', null],
      [1, 'main', 'Revisar el plan con el equipo.', null],
      [2, 'main', '2. Ejecutar la auditoría.', null],
      [2, 'responsible', 'Auditor', null],
      [2, 'record', 'FO-EM-06', null],
      [
        2,
        'main',
        'Texto corrido después de la tabla que ocupa todo el ancho de la página, cruzando el borde.',
        null,
      ],
      [2, 'main', 'Margen derecho fuera de la tabla', null],
    ]);
  });

  it('still finds the columns when the table header repeats at the same height on every page', async () => {
    const page = (n: number, activity: string, responsible: string): PdfLineSpec[] => [
      ...frame(n),
      ...tableHeader(70),
      ...row(120, activity, responsible, `FO-EM-0${String(n)}`),
    ];
    const pdf = await makePdf([
      { lines: page(1, '1. Planear la auditoría.', 'Jefe de Control') },
      { lines: page(2, '2. Ejecutar la auditoría.', 'Auditor') },
    ]);

    expect(await linesOf(pdf)).toEqual([
      [1, 'main', '1. Planear la auditoría.', null],
      [1, 'responsible', 'Jefe de Control', null],
      [1, 'record', 'FO-EM-01', null],
      [2, 'main', '2. Ejecutar la auditoría.', null],
      [2, 'responsible', 'Auditor', null],
      [2, 'record', 'FO-EM-02', null],
    ]);
  });

  it('drops a record title written above the line of "RESPONSABLE", as in PR-EM-09', async () => {
    const header = (top: number): PdfLineSpec[] => [
      { x: 470, top: top - 13, size: 8, runs: [{ text: 'REGISTRO /', bold: true }] },
      { x: 60, top, size: 8, runs: [{ text: 'ACTIVIDAD', bold: true }] },
      { x: 380, top, size: 8, runs: [{ text: 'RESPONSABLE', bold: true }] },
      { x: 470, top, size: 8, runs: [{ text: 'INFORMACIÓN', bold: true }] },
      { x: 466, top: top + 9, size: 8, runs: [{ text: 'DOCUMENTADA', bold: true }] },
    ];
    const pdf = await makePdf([
      { lines: [...header(100), ...row(140, '8. Realizar seguimiento:', 'Auditor', 'FO-EM-15')] },
      { lines: [text(60, 60, 'Texto que no pertenece a ninguna tabla de esta página.')] },
    ]);

    expect(await linesOf(pdf)).toEqual([
      [1, 'main', '8. Realizar seguimiento:', null],
      [1, 'responsible', 'Auditor', null],
      [1, 'record', 'FO-EM-15', null],
      [2, 'main', 'Texto que no pertenece a ninguna tabla de esta página.', null],
    ]);
  });

  it('keeps a page without a table in the main column, header lines that do not repeat included', async () => {
    const pdf = await makePdf([
      { lines: [text(60, 30, '1. OBJETIVO', { bold: true }), text(300, 60, 'Texto a la derecha')] },
      { lines: [text(60, 30, '2. ALCANCE', { bold: true }), text(60, 60, 'Texto')] },
    ]);

    expect(await linesOf(pdf)).toEqual([
      [1, 'main', '1. OBJETIVO', '1. OBJETIVO'],
      [1, 'main', 'Texto a la derecha', null],
      [2, 'main', '2. ALCANCE', '2. ALCANCE'],
      [2, 'main', 'Texto', null],
    ]);
  });

  it('reports the page count and the hash of the file, and the failures without details', async () => {
    const pdf = await makePdf([{ lines: [text(60, 30, 'Uno')] }, { lines: [text(60, 30, 'Dos')] }]);

    const result = await reader.read(pdf);

    expect(result).toMatchObject({
      ok: true,
      value: { pageCount: 2, rawSha256: createHash('sha256').update(pdf).digest('hex') },
    });
    expect(await reader.read(new TextEncoder().encode('<html>'))).toEqual({
      ok: false,
      error: 'not_a_pdf',
    });
  });
});
