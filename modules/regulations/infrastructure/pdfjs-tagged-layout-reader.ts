import {
  type PdfLine,
  type PdfRun,
  pdfReadLimits,
  readPdfLayout,
} from '@app/documents/pdf-layout-reader';
import { err, ok } from '@app/kernel/result';
import type { DocumentLayoutReader, LayoutLine } from '../application/index.ts';
import { frameLines, lineOf } from './pdfjs-document-layout-reader.ts';

// A footnote call is a number in small type inside the line (6.4 pt in an 11 pt line of the Guide).
const callRatio = 0.7;
const isCall = (run: PdfRun, line: PdfLine) =>
  /^\d{1,3}$/.test(run.text.trim()) && run.size < line.fontSize * callRatio;

function layoutLine(page: number, line: PdfLine): LayoutLine {
  const base = lineOf(
    page,
    line,
    line.runs.filter((run) => !isCall(run, line)),
    'main',
  );
  if (!line.table) return { ...base, fontSize: line.fontSize };
  return { ...base, text: line.text, bold: null, fontSize: line.fontSize, table: line.table };
}

// For a tagged PDF (the DAFP Guide): table rows by their tags and artifacts out (in the worker), the
// size of each line for the titles, and the frame rule of the PR-EM for an untagged footer.
export function createPdfjsTaggedLayoutReader(limits = pdfReadLimits): DocumentLayoutReader {
  return {
    read: async (bytes) => {
      const layout = await readPdfLayout(bytes, limits, { tables: true });
      if (!layout.ok) return err(layout.error);
      const { pages } = layout.value;
      const frame = frameLines(
        pages.map((page) => ({ ...page, lines: page.lines.filter((l) => !l.table) })),
      );
      return ok({
        lines: pages.flatMap((page) =>
          page.lines.filter((l) => !frame.has(l)).map((l) => layoutLine(page.number, l)),
        ),
        pageCount: layout.value.pageCount,
        rawSha256: layout.value.sha256,
      });
    },
  };
}
