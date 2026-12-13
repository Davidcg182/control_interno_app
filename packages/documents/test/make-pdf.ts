import {
  degrees,
  type PDFArray,
  PDFDocument,
  type PDFFont,
  PDFName,
  PDFNumber,
  PDFOperator,
  PDFOperatorNames,
  type PDFPage,
  type PDFRef,
  StandardFonts,
} from 'pdf-lib';

export interface PdfRunSpec {
  readonly text: string;
  readonly bold?: boolean;
  // A smaller run on the same top, like a footnote call.
  readonly size?: number;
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

// A cell of a tagged table: its lines in the order they are written. A rotated cell is drawn
// at 90 degrees, one line per column from left to right, like the landscape tables of the Guide.
export interface PdfCellSpec {
  readonly x: number;
  readonly lines: readonly { readonly top: number; readonly text: string }[];
  readonly rotated?: boolean;
}

export interface PdfTableSpec {
  readonly rows: readonly { readonly header?: boolean; readonly cells: readonly PdfCellSpec[] }[];
}

export interface PdfPageSpec {
  readonly lines?: readonly PdfLineSpec[];
  // Drawn after the lines; a page with tables makes the whole document tagged.
  readonly tables?: readonly PdfTableSpec[];
  // Running headers and page numbers, marked as artifacts in a tagged document.
  readonly artifacts?: readonly PdfLineSpec[];
  // Draws a shape and no text, for a page a scanner would produce.
  readonly drawing?: boolean;
}

export const text = (
  x: number,
  top: number,
  value: string,
  options: { bold?: boolean; size?: number } = {},
): PdfLineSpec => ({
  x,
  top,
  runs: [{ text: value, ...(options.bold ? { bold: true } : {}) }],
  ...(options.size ? { size: options.size } : {}),
});

export const letterSize = { width: 612, height: 792 } as const;

interface Fonts {
  readonly regular: PDFFont;
  readonly bold: PDFFont;
}

function drawLine(page: PDFPage, fonts: Fonts, line: PdfLineSpec) {
  const size = line.size ?? 11;
  let x = line.x;
  for (const run of line.runs) {
    const font = run.bold ? fonts.bold : fonts.regular;
    const runSize = run.size ?? size;
    page.drawText(run.text, { x, y: letterSize.height - line.top - runSize, size: runSize, font });
    x += font.widthOfTextAtSize(`${run.text} `, runSize);
  }
}

// Writes the marked content and the structure tree pdf.js reads with getStructTree(): each line
// a P, each cell a TH or TD with one MCID per line of it, artifacts outside the tree. pdf.js
// climbs from each element to the root through /P, so every element names its parent.
class TaggedWriter {
  readonly parents: PDFRef[] = [];
  readonly section: PDFRef;
  private readonly children: PDFRef[] = [];

  private readonly pdf: PDFDocument;
  private readonly page: PDFPage;
  private readonly root: PDFRef;

  constructor(pdf: PDFDocument, page: PDFPage, root: PDFRef) {
    this.pdf = pdf;
    this.page = page;
    this.root = root;
    this.section = pdf.context.nextRef();
  }

  private marked(tag: string, draw: () => void): number {
    const mcid = this.parents.length;
    this.page.pushOperators(
      PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [
        PDFName.of(tag),
        // pdf-lib writes a dictionary operand (BDC needs one) but does not type it as one.
        this.pdf.context.obj({ MCID: mcid }) as unknown as PDFArray,
      ]),
    );
    draw();
    this.page.pushOperators(PDFOperator.of(PDFOperatorNames.EndMarkedContent));
    return mcid;
  }

  private element(ref: PDFRef, role: string, parent: PDFRef, kids: number[] | PDFRef[]) {
    this.pdf.context.assign(
      ref,
      this.pdf.context.obj({ Type: 'StructElem', S: role, P: parent, Pg: this.page.ref, K: kids }),
    );
  }

  paragraph(draw: () => void) {
    const ref = this.pdf.context.nextRef();
    const mcid = this.marked('P', draw);
    this.parents.push(ref);
    this.element(ref, 'P', this.section, [mcid]);
    this.children.push(ref);
  }

  table(spec: PdfTableSpec, drawCell: (cell: PdfCellSpec, index: number) => void) {
    const table = this.pdf.context.nextRef();
    const rows = spec.rows.map((row) => {
      const rowRef = this.pdf.context.nextRef();
      const role = row.header ? 'TH' : 'TD';
      const cells = row.cells.map((cell) => {
        const ref = this.pdf.context.nextRef();
        const mcids = cell.lines.map((_, i) => {
          const mcid = this.marked(role, () => {
            drawCell(cell, i);
          });
          this.parents.push(ref);
          return mcid;
        });
        this.element(ref, role, rowRef, mcids);
        return ref;
      });
      this.element(rowRef, 'TR', table, cells);
      return rowRef;
    });
    this.element(table, 'Table', this.section, rows);
    this.children.push(table);
  }

  artifact(draw: () => void) {
    this.page.pushOperators(
      PDFOperator.of(PDFOperatorNames.BeginMarkedContent, [PDFName.of('Artifact')]),
    );
    draw();
    this.page.pushOperators(PDFOperator.of(PDFOperatorNames.EndMarkedContent));
  }

  finish(structParents: number) {
    this.page.node.set(PDFName.of('StructParents'), PDFNumber.of(structParents));
    this.element(this.section, 'Sect', this.root, this.children);
  }
}

function drawCellLine(page: PDFPage, font: PDFFont, cell: PdfCellSpec, index: number) {
  const line = cell.lines[index];
  if (!line) return;
  const size = 11;
  if (cell.rotated) {
    page.drawText(line.text, {
      x: cell.x + index * (size + 2),
      y: letterSize.height - line.top,
      size,
      font,
      rotate: degrees(90),
    });
    return;
  }
  page.drawText(line.text, { x: cell.x, y: letterSize.height - line.top - size, size, font });
}

// Builds a PDF in memory with Helvetica and Helvetica-Bold: fixtures without versioned binaries.
export async function makePdf(
  pages: readonly PdfPageSpec[],
  options: { encrypted?: boolean } = {},
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const fonts = {
    regular: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
  };
  const tagged = pages.some((spec) => (spec.tables ?? []).length > 0);
  const root = pdf.context.nextRef();
  const writers: TaggedWriter[] = [];
  for (const spec of pages) {
    const page = pdf.addPage([letterSize.width, letterSize.height]);
    const writer = tagged ? new TaggedWriter(pdf, page, root) : undefined;
    for (const line of spec.artifacts ?? []) {
      const draw = () => {
        drawLine(page, fonts, line);
      };
      if (writer) writer.artifact(draw);
      else draw();
    }
    for (const line of spec.lines ?? []) {
      const draw = () => {
        drawLine(page, fonts, line);
      };
      if (writer) writer.paragraph(draw);
      else draw();
    }
    for (const table of spec.tables ?? []) {
      writer?.table(table, (cell, i) => {
        drawCellLine(page, fonts.regular, cell, i);
      });
    }
    if (writer) {
      writer.finish(writers.length);
      writers.push(writer);
    }
    if (spec.drawing) page.drawRectangle({ x: 100, y: 100, width: 200, height: 100 });
  }
  if (tagged) {
    pdf.context.assign(
      root,
      pdf.context.obj({
        Type: 'StructTreeRoot',
        K: writers.map((w) => w.section),
        ParentTree: pdf.context.obj({ Nums: writers.flatMap((w, i) => [i, w.parents]) }),
      }),
    );
    pdf.catalog.set(PDFName.of('StructTreeRoot'), root);
    pdf.catalog.set(PDFName.of('MarkInfo'), pdf.context.obj({ Marked: true }));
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
