// What the domain sees of a PDF: lines with their page and position, never the PDF library.
export const layoutColumns = ['main', 'responsible', 'record'] as const;
export type LayoutColumn = (typeof layoutColumns)[number];

export interface LayoutLine {
  readonly page: number;
  readonly top: number;
  readonly x0: number;
  readonly text: string;
  readonly bold: string | null;
  readonly column: LayoutColumn;
  // Read only from a guide: the size tells titles apart, and a table row comes as one line.
  readonly fontSize?: number;
  readonly table?: { readonly header: boolean };
}

export interface DocumentSectionLocator {
  readonly kind: 'document_section';
  readonly path: string;
  readonly pages: readonly number[];
}

export interface DocumentChunk {
  readonly ordinal: number;
  readonly heading: string;
  readonly body: string;
  readonly locator: DocumentSectionLocator;
  readonly indexable: boolean;
}

export interface SectionDraft {
  readonly path: string;
  readonly lines: LayoutLine[];
  readonly indexable: boolean;
}

const pagesOf = (lines: readonly LayoutLine[]) =>
  [...new Set(lines.map((l) => l.page))].sort((a, b) => a - b);

// Main column first, then the responsible and record columns of an activity table, if any.
function bodyOf(lines: readonly LayoutLine[]): string {
  const inColumn = (column: LayoutColumn) =>
    lines.filter((l) => l.column === column).map((l) => l.text);
  let body = inColumn('main').join('\n');
  const responsible = inColumn('responsible');
  const record = inColumn('record');
  if (responsible.length > 0) body += `\nResponsable: ${responsible.join(' ')}`;
  if (record.length > 0) body += `\nRegistro: ${record.join(' ')}`;
  return body;
}

export interface ChunkDraft {
  readonly path: string;
  readonly body: string;
  readonly pages: readonly number[];
  readonly indexable: boolean;
}

// A section name repeated in the document (PR-EM-01 repeats activity numbers, a long section of
// a guide is split) gets " (2)".
export function numberedChunks(
  document: { readonly title: string },
  drafts: readonly ChunkDraft[],
): DocumentChunk[] {
  const seen = new Map<string, number>();
  return drafts.map((draft, ordinal) => {
    const count = (seen.get(draft.path) ?? 0) + 1;
    seen.set(draft.path, count);
    const path = count > 1 ? `${draft.path} (${String(count)})` : draft.path;
    return {
      ordinal,
      heading: `${document.title} — ${path}`,
      body: draft.body,
      locator: { kind: 'document_section', path, pages: [...draft.pages] },
      indexable: draft.indexable,
    };
  });
}

export const chunksOf = (
  document: { readonly title: string },
  drafts: readonly SectionDraft[],
): DocumentChunk[] =>
  numberedChunks(
    document,
    drafts
      .filter((d) => d.lines.length > 0)
      .map((d) => ({
        path: d.path,
        body: bodyOf(d.lines),
        pages: pagesOf(d.lines),
        indexable: d.indexable,
      })),
  );
