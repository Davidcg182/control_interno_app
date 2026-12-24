import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { childrenOf } from '../test/isolation/children.ts';
import { letterSize, makePdf, type PdfPageSpec, text } from '../test/make-pdf.ts';
import { pdfReadLimits, readPdfLayout } from './pdf-layout-reader.ts';

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

const layoutOf = async (
  bytes: Uint8Array,
  limits = pdfReadLimits,
  options: { tables?: boolean } = {},
) => {
  const result = await readPdfLayout(bytes, limits, options);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

describe('readPdfLayout', () => {
  it('groups the runs of each line, orders lines top to bottom and reports the file', async () => {
    const pdf = await makePdf([
      {
        lines: [
          text(57, 200, 'segunda línea del cuerpo'),
          text(57, 120, '1. OBJETIVO', { bold: true }),
          // Two runs at almost the same height are one line (3 pt tolerance), read left to right.
          { x: 300, top: 160, runs: [{ text: 'columna derecha' }] },
          { x: 57, top: 161.5, runs: [{ text: 'columna izquierda' }] },
        ],
      },
    ]);

    const layout = await layoutOf(pdf);

    expect(layout).toMatchObject({
      pageCount: 1,
      sha256: sha256(pdf),
      sizeBytes: pdf.byteLength,
      pages: [{ number: 1, width: letterSize.width, height: letterSize.height }],
    });
    const lines = layout.pages[0]?.lines ?? [];
    expect(lines.map((l) => l.text)).toEqual([
      '1. OBJETIVO',
      'columna izquierda columna derecha',
      'segunda línea del cuerpo',
    ]);
    expect(lines[0]?.top).toBeCloseTo(120, 0);
    expect(lines[0]?.x0).toBeCloseTo(57, 0);
    expect(lines[0]?.fontSize).toBeCloseTo(11, 0);
    expect(lines[1]?.runs.map((r) => [r.text, Math.round(r.x0)])).toEqual([
      ['columna izquierda', 57],
      ['columna derecha', 300],
    ]);
  });

  it('marks the leading bold part of a line from the font, with the spaces of the line', async () => {
    const pdf = await makePdf([
      {
        lines: [
          {
            x: 57,
            top: 100,
            runs: [
              { text: '1.', bold: true },
              { text: 'Identificar', bold: true },
              { text: 'la No Conformidad:', bold: true },
              { text: 'El Líder del Proceso identifica' },
            ],
          },
          text(57, 130, 'Texto sin negrita'),
          {
            x: 57,
            top: 160,
            runs: [{ text: 'Normal' }, { text: 'después negrita', bold: true }],
          },
        ],
      },
    ]);

    const [first, plain, late] = (await layoutOf(pdf)).pages[0]?.lines ?? [];

    expect(first).toMatchObject({
      text: '1. Identificar la No Conformidad: El Líder del Proceso identifica',
      boldPrefix: '1. Identificar la No Conformidad:',
    });
    expect([first?.runs.at(0)?.bold, first?.runs.at(-1)?.bold]).toEqual([true, false]);
    expect(plain?.boldPrefix).toBeNull();
    expect(late?.boldPrefix).toBeNull();
  });

  it('numbers the pages from 1 and keeps the lines of each page apart', async () => {
    const pdf = await makePdf([
      { lines: [text(57, 100, 'primera página')] },
      { lines: [text(57, 100, 'segunda página'), text(450, 745, 'Página 2 de 2')] },
    ]);

    const layout = await layoutOf(pdf);

    expect(layout.pageCount).toBe(2);
    expect(layout.pages.map((p) => [p.number, p.lines.map((l) => l.text)])).toEqual([
      [1, ['primera página']],
      [2, ['segunda página', 'Página 2 de 2']],
    ]);
  });

  describe('with tables, reads the rows of a tagged table by its tags', () => {
    const taggedPage: PdfPageSpec = {
      artifacts: [text(57, 20, 'Capítulo 3', { size: 6 })],
      lines: [text(57, 100, 'Párrafo antes de la tabla.'), text(57, 300, 'Párrafo después.')],
      tables: [
        {
          rows: [
            {
              header: true,
              cells: [
                { x: 57, lines: [{ top: 150, text: 'Atributo' }] },
                { x: 250, lines: [{ top: 150, text: 'Explicación' }] },
              ],
            },
            {
              cells: [
                { x: 57, lines: [{ top: 175, text: 'Preciso' }] },
                {
                  x: 250,
                  lines: [
                    { top: 175, text: 'No tiene Plan de Mejo-' },
                    { top: 190, text: 'ramiento asociado' },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    it('gives one line per row, cells joined by " | ", in place, without artifacts', async () => {
      const pdf = await makePdf([taggedPage]);

      const lines = (await layoutOf(pdf, pdfReadLimits, { tables: true })).pages[0]?.lines ?? [];

      expect(lines.map((l) => [l.text, l.table])).toEqual([
        ['Párrafo antes de la tabla.', undefined],
        ['Atributo | Explicación', { header: true }],
        ['Preciso | No tiene Plan de Mejo- ramiento asociado', { header: false }],
        ['Párrafo después.', undefined],
      ]);
      expect(lines[1]?.top).toBeCloseTo(150, 0);
    });

    it('reads a rotated cell in the order it was written, with a space at each line end', async () => {
      const pdf = await makePdf([
        {
          tables: [
            {
              rows: [
                {
                  cells: [
                    {
                      x: 100,
                      rotated: true,
                      lines: [
                        { top: 300, text: 'Proceso de' },
                        { top: 300, text: 'gestión' },
                      ],
                    },
                    { x: 160, rotated: true, lines: [{ top: 300, text: '3 años' }] },
                  ],
                },
              ],
            },
          ],
        },
      ]);

      const lines = (await layoutOf(pdf, pdfReadLimits, { tables: true })).pages[0]?.lines ?? [];

      expect(lines.map((l) => l.text)).toEqual(['Proceso de gestión | 3 años']);
    });

    it('reports the size of each run, so a footnote call can be told apart', async () => {
      const pdf = await makePdf([
        {
          lines: [{ x: 57, top: 100, runs: [{ text: 'COSO 2013' }, { text: '3', size: 6 }] }],
        },
      ]);

      const [line] = (await layoutOf(pdf)).pages[0]?.lines ?? [];

      expect(line?.runs.map((r) => [r.text, Math.round(r.size)])).toEqual([
        ['COSO 2013', 11],
        ['3', 6],
      ]);
    });

    it('reads a tagged table line by line, artifacts included, without the option', async () => {
      const pdf = await makePdf([taggedPage]);

      const lines = (await layoutOf(pdf)).pages[0]?.lines ?? [];

      expect(lines.map((l) => l.text)).toEqual([
        'Capítulo 3',
        'Párrafo antes de la tabla.',
        'Atributo Explicación',
        'Preciso No tiene Plan de Mejo-',
        'ramiento asociado',
        'Párrafo después.',
      ]);
      expect(lines.every((l) => l.table === undefined)).toBe(true);
    });

    it('reads an untagged PDF with the option as it does without it', async () => {
      const pdf = await makePdf([
        { lines: [text(57, 100, 'Primera línea'), text(57, 130, 'Segunda línea')] },
      ]);

      const withTables = await layoutOf(pdf, pdfReadLimits, { tables: true });

      expect(withTables).toEqual(await layoutOf(pdf));
    });
  });

  describe('rejects a hostile file with its reason only (CA2)', () => {
    it('is not a PDF', async () => {
      const docx = new TextEncoder().encode('PK\u0003\u0004 not a pdf at all');

      expect(await readPdfLayout(docx)).toEqual({ ok: false, error: 'not_a_pdf' });
    });

    it('is larger than the limit, before parsing it', async () => {
      const pdf = await makePdf([{ lines: [text(57, 100, 'texto')] }]);

      expect(await readPdfLayout(pdf, { ...pdfReadLimits, maxBytes: pdf.byteLength - 1 })).toEqual({
        ok: false,
        error: 'too_large',
      });
    });

    it('is encrypted', async () => {
      const pdf = await makePdf([{ lines: [text(57, 100, 'texto')] }], { encrypted: true });

      expect(await readPdfLayout(pdf)).toEqual({ ok: false, error: 'encrypted' });
    });

    it('has more pages than the limit', async () => {
      const pdf = await makePdf([{}, {}, { lines: [text(57, 100, 'texto')] }]);

      expect(await readPdfLayout(pdf, { ...pdfReadLimits, maxPages: 2 })).toEqual({
        ok: false,
        error: 'too_many_pages',
      });
    });

    it('has no text on any page, like a scan', async () => {
      const pdf = await makePdf([{ drawing: true }, { drawing: true }]);

      expect(await readPdfLayout(pdf)).toEqual({ ok: false, error: 'no_text' });
    });

    it('starts like a PDF but cannot be read', async () => {
      const broken = new TextEncoder().encode('%PDF-1.7\n1 0 obj << /Type /Catalog >> garbage');

      expect(await readPdfLayout(broken)).toEqual({ ok: false, error: 'unreadable' });
    });

    it('takes longer than the time limit', async () => {
      const pdf = await makePdf([{ lines: [text(57, 100, 'texto')] }]);

      expect(await readPdfLayout(pdf, { ...pdfReadLimits, timeoutMs: 1 })).toEqual({
        ok: false,
        error: 'timeout',
      });
    });

    it('answers busy when another read does not end in time, and leaves no process (CA10)', async () => {
      const pdf = await makePdf([{ lines: [text(57, 100, 'texto')] }]);

      const first = readPdfLayout(pdf);
      const second = readPdfLayout(pdf, { ...pdfReadLimits, turnTimeoutMs: 1 });

      expect(await second).toEqual({ ok: false, error: 'busy' });
      expect((await first).ok).toBe(true);
      expect(childrenOf(process.pid)).toEqual([]);
    });
  });
});
