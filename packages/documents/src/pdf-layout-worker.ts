import { parentPort, workerData } from 'node:worker_threads';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

export type PdfReadFailure =
  'not_a_pdf' | 'too_large' | 'encrypted' | 'too_many_pages' | 'no_text' | 'timeout' | 'unreadable';

export interface PdfRun {
  readonly x0: number;
  readonly x1: number;
  readonly text: string;
  readonly bold: boolean;
}

export interface PdfLine {
  readonly top: number;
  readonly x0: number;
  readonly x1: number;
  readonly text: string;
  readonly fontSize: number;
  readonly boldPrefix: string | null;
  readonly runs: readonly PdfRun[];
}

export interface PdfPage {
  readonly number: number;
  readonly width: number;
  readonly height: number;
  readonly lines: readonly PdfLine[];
}

export type WorkerAnswer = { ok: true; pages: PdfPage[] } | { ok: false; error: PdfReadFailure };

interface PlacedRun extends PdfRun {
  readonly top: number;
  readonly size: number;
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
    runs: sorted.map(({ x0, x1, text: t, bold }) => ({ x0, x1, text: t, bold })),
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

async function read(data: Uint8Array, maxPages: number): Promise<WorkerAnswer> {
  const document = await getDocument({
    data,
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
    const content = await page.getTextContent();
    // The fonts are loaded by the operator list; only then does commonObjs answer for them.
    await page.getOperatorList();
    const runs: PlacedRun[] = [];
    for (const item of content.items) {
      if (!('str' in item) || item.str.trim() === '') continue;
      const font = page.commonObjs.get(item.fontName) as FontInfo | null;
      // pdf.js types the matrix and the point as any: [a, b, c, d, e, f] and [x, y] in points.
      const [, , , , e = 0, f = 0] = item.transform as number[];
      const [x, y] = viewport.convertToViewportPoint(e, f) as [number, number];
      runs.push({
        x0: x,
        x1: x + item.width,
        top: y - item.height,
        text: item.str,
        size: item.height,
        bold: font?.bold === true || /bold/i.test(font?.name ?? ''),
      });
    }
    pages.push({ number, width: viewport.width, height: viewport.height, lines: groupLines(runs) });
  }
  if (pages.every((p) => p.lines.length === 0)) return { ok: false, error: 'no_text' };
  return { ok: true, pages };
}

const isPasswordError = (error: unknown) =>
  error instanceof Error && error.name === 'PasswordException';

const input = workerData as { data: Uint8Array; maxPages: number };
read(input.data, input.maxPages)
  .catch((error: unknown): WorkerAnswer => ({
    ok: false,
    error: isPasswordError(error) ? 'encrypted' : 'unreadable',
  }))
  .then((answer) => parentPort?.postMessage(answer))
  .catch(() => undefined);
