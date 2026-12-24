import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

export type PdfReadFailure =
  | 'not_a_pdf'
  | 'too_large'
  | 'encrypted'
  | 'too_many_pages'
  | 'no_text'
  | 'busy'
  | 'timeout'
  | 'unreadable';

export interface PdfRun {
  readonly x0: number;
  readonly x1: number;
  readonly text: string;
  readonly bold: boolean;
  readonly size: number;
}

export interface PdfLine {
  readonly top: number;
  readonly x0: number;
  readonly x1: number;
  readonly text: string;
  readonly fontSize: number;
  readonly boldPrefix: string | null;
  readonly runs: readonly PdfRun[];
  // A row of a tagged table: its cells joined by " | ", header when every cell is a TH.
  readonly table?: { readonly header: boolean };
}

export interface PdfPage {
  readonly number: number;
  readonly width: number;
  readonly height: number;
  readonly lines: readonly PdfLine[];
}

export interface PdfRequest {
  readonly bytes: Uint8Array;
  readonly maxPages: number;
  readonly tables: boolean;
}

export type PdfAnswer = { ok: true; pages: PdfPage[] } | { ok: false; error: PdfReadFailure };

interface PlacedRun extends PdfRun {
  readonly top: number;
}

// Same tolerance as the S0-03 pdfplumber extraction: runs within 3 pt of height are one line.
const lineTolerance = 3;
// A gap wider than this share of the font size is a space between words (pdf.js gives runs
// without the spaces a word processor positions instead of writing).
const spaceGap = 0.15;

const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();

function lineOf(runs: readonly PlacedRun[]): PdfLine {
  const sorted = [...runs].sort((a, b) => a.x0 - b.x0);
  const size = Math.max(...sorted.map((r) => r.size));
  let text = '';
  let boldEnd: number | null = null;
  let leadingBold = true;
  let previous: PlacedRun | undefined;
  for (const run of sorted) {
    if (previous && run.x0 - previous.x1 > size * spaceGap) text += ' ';
    text += run.text;
    leadingBold &&= run.bold;
    if (leadingBold) boldEnd = text.length;
    previous = run;
  }
  const first = sorted[0];
  const boldPrefix = boldEnd === null ? '' : collapse(text.slice(0, boldEnd));
  return {
    top: Math.min(...sorted.map((r) => r.top)),
    x0: first?.x0 ?? 0,
    x1: Math.max(...sorted.map((r) => r.x1)),
    text: collapse(text),
    fontSize: size,
    boldPrefix: boldPrefix || null,
    runs: sorted.map(({ x0, x1, text: t, bold, size: s }) => ({ x0, x1, text: t, bold, size: s })),
  };
}

function groupLines(runs: PlacedRun[]): PdfLine[] {
  const sorted = runs.sort((a, b) => Math.round(a.top) - Math.round(b.top) || a.x0 - b.x0);
  const groups: PlacedRun[][] = [];
  for (const run of sorted) {
    const last = groups.at(-1);
    const lastTop = last?.[0]?.top;
    if (last && lastTop !== undefined && Math.abs(lastTop - run.top) <= lineTolerance)
      last.push(run);
    else groups.push([run]);
  }
  return groups.map(lineOf);
}

interface FontInfo {
  readonly bold?: boolean;
  readonly name?: string;
}

interface Cell {
  readonly header: boolean;
  readonly parts: string[];
  readonly runs: PlacedRun[];
}

interface Row {
  readonly table: object;
  readonly cells: Cell[];
}

interface StructNode {
  readonly role?: string;
  readonly type?: string;
  readonly id?: string;
  readonly children?: readonly StructNode[];
}

const contentIds = (node: StructNode): string[] =>
  (node.children ?? []).flatMap((child) =>
    child.type === 'content' && child.id ? [child.id] : contentIds(child),
  );

// The rows of every table of the page, in the order of the structure tree, and the cell each
// marked-content id belongs to.
function tableCells(root: StructNode | null) {
  const cellOf = new Map<string, Cell>();
  const rows: Row[] = [];
  const walk = (node: StructNode, table: object | undefined) => {
    if (node.type === 'content') return;
    const current = node.role === 'Table' ? {} : table;
    if (node.role === 'TR' && current) {
      const cells = (node.children ?? [])
        .filter((child) => child.role === 'TH' || child.role === 'TD')
        .map((child) => {
          const cell: Cell = { header: child.role === 'TH', parts: [], runs: [] };
          for (const id of contentIds(child)) cellOf.set(id, cell);
          return cell;
        });
      rows.push({ table: current, cells });
      return;
    }
    for (const child of node.children ?? []) walk(child, current);
  };
  if (root) walk(root, undefined);
  return { cellOf, rows };
}

// A table is placed as one block at the top of its first run; its rows keep the order of the tree
// and a cell its text in the order it was written, so a rotated table reads right too.
function withTables(free: readonly PdfLine[], rows: readonly Row[]): PdfLine[] {
  const blocks = free.map((line) => ({ top: line.top, x0: line.x0, lines: [line] }));
  const tables = new Map<object, { top: number; x0: number; lines: PdfLine[] }>();
  for (const row of rows) {
    const runs = row.cells.flatMap((c) => c.runs);
    if (runs.length === 0) continue;
    const line = lineOf(runs);
    const tableLine: PdfLine = {
      ...line,
      text: row.cells.map((c) => collapse(c.parts.join(''))).join(' | '),
      boldPrefix: null,
      table: { header: row.cells.every((c) => c.header) },
    };
    const block = tables.get(row.table) ?? { top: Infinity, x0: Infinity, lines: [] };
    tables.set(row.table, block);
    block.top = Math.min(block.top, line.top);
    block.x0 = Math.min(block.x0, line.x0);
    block.lines.push(tableLine);
  }
  for (const block of tables.values()) {
    block.lines = block.lines.map((line) => ({ ...line, top: block.top }));
    blocks.push(block);
  }
  return blocks.sort((a, b) => a.top - b.top || a.x0 - b.x0).flatMap((b) => b.lines);
}

interface MarkedContent {
  readonly type: string;
  readonly id?: string | null;
  readonly tag?: string;
}

async function read({ bytes, maxPages, tables }: PdfRequest): Promise<PdfAnswer> {
  const document = await getDocument({
    data: new Uint8Array(bytes),
    disableFontFace: true,
    useSystemFonts: false,
    fontExtraProperties: true,
    verbosity: 0,
  }).promise;
  if (document.numPages > maxPages) return { ok: false, error: 'too_many_pages' };
  const pages: PdfPage[] = [];
  for (let number = 1; number <= document.numPages; number++) {
    const page = await document.getPage(number);
    const viewport = page.getViewport({ scale: 1 });
    const { cellOf, rows } = tables
      ? tableCells(await page.getStructTree())
      : { cellOf: new Map<string, Cell>(), rows: [] };
    const content = await page.getTextContent({ includeMarkedContent: tables });
    // The fonts are loaded by the operator list; only then does commonObjs answer for them.
    await page.getOperatorList();
    const runs: PlacedRun[] = [];
    const marks: MarkedContent[] = [];
    for (const item of content.items) {
      if (!('str' in item)) {
        const mark = item as MarkedContent;
        if (mark.type === 'endMarkedContent') marks.pop();
        else marks.push(mark);
        continue;
      }
      const id = marks.findLast((m) => m.id)?.id;
      const cell = id ? cellOf.get(id) : undefined;
      cell?.parts.push(`${item.hasEOL ? ' ' : ''}${item.str}`);
      if (item.str.trim() === '' || marks.some((m) => m.tag === 'Artifact')) continue;
      const font = page.commonObjs.get(item.fontName) as FontInfo | null;
      // pdf.js types the matrix and the point as any: [a, b, c, d, e, f] and [x, y] in points.
      const [, , , , e = 0, f = 0] = item.transform as number[];
      const [x, y] = viewport.convertToViewportPoint(e, f) as [number, number];
      const run = {
        x0: x,
        x1: x + item.width,
        top: y - item.height,
        text: item.str,
        size: item.height,
        bold: font?.bold === true || /bold/i.test(font?.name ?? ''),
      };
      if (cell) cell.runs.push(run);
      else runs.push(run);
    }
    const lines = groupLines(runs);
    pages.push({
      number,
      width: viewport.width,
      height: viewport.height,
      lines: rows.length > 0 ? withTables(lines, rows) : lines,
    });
  }
  if (pages.every((p) => p.lines.length === 0)) return { ok: false, error: 'no_text' };
  return { ok: true, pages };
}

const isPasswordError = (error: unknown) =>
  error instanceof Error && error.name === 'PasswordException';

// Only the reason leaves: pdf.js messages may quote the file.
export const readPdfPages = (request: PdfRequest): Promise<PdfAnswer> =>
  read(request).catch((error: unknown): PdfAnswer => ({
    ok: false,
    error: isPasswordError(error) ? 'encrypted' : 'unreadable',
  }));
