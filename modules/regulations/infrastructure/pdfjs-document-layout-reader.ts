import {
  type PdfLine,
  type PdfPage,
  type PdfRun,
  pdfReadLimits,
  readPdfLayout,
} from '@app/documents/pdf-layout-reader';
import { err, ok } from '@app/kernel/result';
import {
  type DocumentLayoutReader,
  type LayoutColumn,
  layoutColumns as layoutColumnsInOrder,
  type LayoutLine,
} from '../application/index.ts';

// Column borders from the header row of the activity table, measured in T3 (spike/conclusion.md).
const borderTolerance = 3;
const repeatTolerance = 2;
const headerWords = /^(ACTIVIDAD(ES)?|RESPONSABLE|REGISTRO|INFORMACIÓN|DOCUMENTADA|\/)$/;
// The header row spans from a line above "RESPONSABLE" (PR-EM-09) to two lines below it.
const headerAbove = 15;
const headerBelow = 30;

interface Borders {
  readonly responsible: number;
  readonly record: number;
}

const isHeaderRun = (run: PdfRun) =>
  run.text
    .toUpperCase()
    .split(/[\s/]+/)
    .filter(Boolean)
    .every((word) => headerWords.test(word));

const frameKey = (line: PdfLine) => line.text.replace(/\d+/g, '#');

// Header and footer: the same text (page numbers aside) at the same height on half the pages or
// more, and on two at least. By groups and with a window that only moves down: a whole document
// may repeat one line, and this runs in the API's own process.
export function frameLines(pages: readonly PdfPage[]): Set<PdfLine> {
  const needed = Math.max(2, Math.ceil(pages.length / 2));
  const lines = pages.flatMap((page) => page.lines.map((line) => ({ page: page.number, line })));
  const frame = new Set<PdfLine>();
  for (const group of Map.groupBy(lines, ({ line }) => frameKey(line)).values()) {
    const same = group.toSorted((a, b) => a.line.top - b.line.top);
    const linesOnPage = new Map<number, number>();
    let from = 0;
    let to = 0;
    for (const { line } of same) {
      for (let next = same[to]; next && next.line.top - line.top <= repeatTolerance;) {
        linesOnPage.set(next.page, (linesOnPage.get(next.page) ?? 0) + 1);
        to += 1;
        next = same[to];
      }
      for (let first = same[from]; first && line.top - first.line.top > repeatTolerance;) {
        const left = (linesOnPage.get(first.page) ?? 0) - 1;
        if (left > 0) linesOnPage.set(first.page, left);
        else linesOnPage.delete(first.page);
        from += 1;
        first = same[from];
      }
      if (linesOnPage.size >= needed) frame.add(line);
    }
  }
  return frame;
}

function bordersOf(lines: readonly PdfLine[], headerTop: number): Borders | null {
  const band = lines.filter((l) => inHeaderBand(l, headerTop));
  const runs = band.flatMap((l) => l.runs);
  const responsible = runs.find((r) => r.text.trim().toUpperCase() === 'RESPONSABLE');
  const record = runs.filter((r) => /REGISTRO|INFORMACIÓN|DOCUMENTADA/.test(r.text.toUpperCase()));
  if (!responsible || record.length === 0) return null;
  return { responsible: responsible.x0, record: Math.min(...record.map((r) => r.x0)) };
}

const inHeaderBand = (line: PdfLine, headerTop: number) =>
  line.top >= headerTop - headerAbove && line.top <= headerTop + headerBelow;

const columnOf = (run: PdfRun, borders: Borders): LayoutColumn => {
  if (run.x0 >= borders.record - borderTolerance) return 'record';
  return run.x0 >= borders.responsible - borderTolerance ? 'responsible' : 'main';
};

// Same assembly as the reader of the pages: a space where the gap between runs shows one.
export function lineOf(page: number, line: PdfLine, runs: readonly PdfRun[], column: LayoutColumn) {
  let text = '';
  let bold = '';
  let inBold = true;
  for (const [i, run] of runs.entries()) {
    const previous = runs[i - 1];
    const gap = previous && run.x0 - previous.x1 > line.fontSize * 0.15 ? ' ' : '';
    text += gap + run.text;
    inBold &&= run.bold;
    if (inBold) bold += gap + run.text;
  }
  const trimmedBold = bold.trim();
  return {
    page,
    top: line.top,
    x0: runs[0]?.x0 ?? line.x0,
    text: text.trim(),
    bold: trimmedBold === '' ? null : trimmedBold,
    column,
  } satisfies LayoutLine;
}

const crossesResponsible = (line: PdfLine, borders: Borders) =>
  line.runs.some((r) => r.x0 < borders.responsible - borderTolerance && r.x1 > borders.responsible);

// Before the table header, and from the first line that crosses the responsible border on, the
// page is one main column; inside the table each run goes to the column under its header. The
// header row repeats at the same height on every page, so it is found before the frame is removed.
function pageLines(page: PdfPage, frame: Set<PdfLine>): LayoutLine[] {
  const header = page.lines.find((l) =>
    l.runs.some((r) => r.text.trim().toUpperCase() === 'RESPONSABLE'),
  );
  const borders = header ? bordersOf(page.lines, header.top) : null;
  const lines = page.lines.filter((l) => !frame.has(l));
  if (!header || !borders) return lines.map((line) => lineOf(page.number, line, line.runs, 'main'));
  const out: LayoutLine[] = [];
  let state: 'before' | 'table' | 'after' = 'before';
  for (const line of lines) {
    if (state === 'before' && line.top >= header.top - headerAbove) state = 'table';
    if (state === 'table' && inHeaderBand(line, header.top) && line.runs.every(isHeaderRun)) {
      continue;
    }
    if (state === 'table' && crossesResponsible(line, borders)) state = 'after';
    if (state !== 'table') {
      out.push(lineOf(page.number, line, line.runs, 'main'));
      continue;
    }
    for (const column of layoutColumnsInOrder) {
      const runs = line.runs.filter((r) => columnOf(r, borders) === column);
      if (runs.length > 0) out.push(lineOf(page.number, line, runs, column));
    }
  }
  return out;
}

export function createPdfjsDocumentLayoutReader(limits = pdfReadLimits): DocumentLayoutReader {
  return {
    read: async (bytes) => {
      const layout = await readPdfLayout(bytes, limits);
      if (!layout.ok) return err(layout.error);
      const frame = frameLines(layout.value.pages);
      return ok({
        lines: layout.value.pages.flatMap((page) => pageLines(page, frame)),
        pageCount: layout.value.pageCount,
        rawSha256: layout.value.sha256,
      });
    },
  };
}
