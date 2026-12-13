import { makePdf, text } from '@app/documents/testing/pdf';
import { describe, expect, it } from 'vitest';
import { createPdfjsTaggedLayoutReader } from './pdfjs-tagged-layout-reader.ts';

const reader = createPdfjsTaggedLayoutReader();

const layoutOf = async (bytes: Uint8Array) => {
  const result = await reader.read(bytes);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

// A page of the Guide: running header marked as artifact, a footer repeated on every page (the
// frame rule of the PR-EM still applies), a title, a paragraph and a tagged table.
const page = (n: number) => ({
  artifacts: [text(51, 19, 'Capítulo 3', { size: 6 })],
  lines: [
    text(51, 52, n === 1 ? '3.1. Mandato y estatuto' : 'Continúa el texto.', {
      size: n === 1 ? 14 : 11,
    }),
    text(51, 760, 'Guía para la gestión estratégica'),
  ],
  tables: [
    {
      rows: [
        {
          header: true,
          cells: [
            { x: 51, lines: [{ top: 150, text: 'Atributo' }] },
            { x: 250, lines: [{ top: 150, text: 'Explicación' }] },
          ],
        },
      ],
    },
  ],
});

describe('pdf.js tagged layout reader', () => {
  it('gives lines with their size and table rows, without artifacts nor the repeated frame', async () => {
    const layout = await layoutOf(await makePdf([page(1), page(2)]));

    expect(layout.pageCount).toBe(2);
    expect(
      layout.lines.map((l) => [l.page, l.text, Math.round(l.fontSize ?? 0), l.table, l.column]),
    ).toEqual([
      [1, '3.1. Mandato y estatuto', 14, undefined, 'main'],
      [1, 'Atributo | Explicación', 11, { header: true }, 'main'],
      [2, 'Continúa el texto.', 11, undefined, 'main'],
      [2, 'Atributo | Explicación', 11, { header: true }, 'main'],
    ]);
  });

  it('drops a footnote call written as a small number inside the line', async () => {
    const layout = await layoutOf(
      await makePdf([
        {
          lines: [
            {
              x: 51,
              top: 100,
              runs: [{ text: 'Comisión Treadway COSO 2013' }, { text: '3', size: 6 }],
            },
            { x: 51, top: 124, runs: [{ text: 'que define el control interno.' }] },
          ],
          tables: [{ rows: [{ cells: [{ x: 51, lines: [{ top: 200, text: 'celda' }] }] }] }],
        },
      ]),
    );

    expect(layout.lines.map((l) => l.text)).toEqual([
      'Comisión Treadway COSO 2013',
      'que define el control interno.',
      'celda',
    ]);
  });
});
