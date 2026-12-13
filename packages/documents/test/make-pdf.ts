import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';

export interface PdfRunSpec {
  readonly text: string;
  readonly bold?: boolean;
}

// One line of text: its runs are drawn one after the other with a space between them, so a line
// can start in bold and continue in regular type, or come as one run per word.
export interface PdfLineSpec {
  readonly x: number;
  // Distance from the top of the page to the top of the text, as the reader reports it.
  readonly top: number;
  readonly runs: readonly PdfRunSpec[];
  readonly size?: number;
}

export interface PdfPageSpec {
  readonly lines?: readonly PdfLineSpec[];
  // Draws a shape and no text, for a page a scanner would produce.
  readonly drawing?: boolean;
}

export const text = (
  x: number,
  top: number,
  value: string,
  options: { bold?: boolean } = {},
): PdfLineSpec => ({ x, top, runs: [{ text: value, ...options }] });

export const letterSize = { width: 612, height: 792 } as const;

// Builds a PDF in memory with Helvetica and Helvetica-Bold: fixtures without versioned binaries.
export async function makePdf(
  pages: readonly PdfPageSpec[],
  options: { encrypted?: boolean } = {},
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  for (const spec of pages) {
    const page = pdf.addPage([letterSize.width, letterSize.height]);
    for (const line of spec.lines ?? []) {
      const size = line.size ?? 11;
      let x = line.x;
      for (const run of line.runs) {
        const font = run.bold ? bold : regular;
        page.drawText(run.text, { x, y: letterSize.height - line.top - size, size, font });
        x += font.widthOfTextAtSize(`${run.text} `, size);
      }
    }
    if (spec.drawing) page.drawRectangle({ x: 100, y: 100, width: 200, height: 100 });
  }
  // A Standard security handler entry is enough: a reader must refuse before decrypting anything.
  if (options.encrypted) {
    pdf.context.trailerInfo.Encrypt = pdf.context.obj({
      Filter: PDFName.of('Standard'),
      V: 1,
      R: 2,
      P: -4,
    });
  }
  return pdf.save({ useObjectStreams: false });
}
