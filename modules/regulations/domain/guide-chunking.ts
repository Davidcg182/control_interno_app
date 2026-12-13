import {
  type ChunkDraft,
  type DocumentChunk,
  type LayoutLine,
  numberedChunks,
} from './document-layout.ts';

// Layout of the DAFP Guide (InDesign, tagged, no bold titles): titles are told by their size and
// the shape of their block; sizes and gaps measured in F0-14 (docs/diseno/018-F0-14-guia-dafp-corpus.md).
const bodySize = 11;
const largeTitle = 20;
const sectionTitle = 13;
const minTitle = 11.5;
const smallText = 10;
const titleGap = 40;
const paragraphGap = 2.6;
export const guideChunkLimit = 3000;

const frontMatter = 'Portada y contenido';
const backMatter = 'Anexos y referencias';
const chapter = /^Capítulo \d+$/;
const numbered = /^([A-Z]|\d+(?:\.\d+)*)\.?\s+(\S.*)$/;
const footnoteStart = /^\d{1,3}\s+\S/;
const footnoteCall = /^\d{1,2}$/;
const caption = /^(Tabla|Figura) \d+\./;
const bullet = /^[•●▪]\s/;
const sentenceEnd = /[.:;]$/;

const sizeOf = (line: LayoutLine) => line.fontSize ?? bodySize;
const isSmall = (line: LayoutLine) => sizeOf(line) < smallText;
const isLarge = (line: LayoutLine) => sizeOf(line) >= largeTitle;

// "Audi-" + "toría" is one word; "MIPG -" or "Em-" + "Sistema" keep their hyphen.
const joinLine = (text: string, next: string) =>
  /\p{Ll}-$/u.test(text) && /^\p{Ll}/u.test(next) ? text.slice(0, -1) + next : `${text} ${next}`;
const joinCellLines = (row: string) => row.replace(/(\p{Ll})- (\p{Ll})/gu, '$1$2');

interface Unit {
  text: string;
  readonly pages: Set<number>;
}

// The bottom of a page from its first small numbered line on, if nothing larger follows it.
function footnotesOf(lines: readonly LayoutLine[]): Set<LayoutLine> {
  const notes = new Set<LayoutLine>();
  let page: LayoutLine[] = [];
  const closePage = () => {
    let cut = page.length;
    for (let i = page.length - 1; i >= 0; i--) {
      const line = page[i];
      if (!line || !isSmall(line) || line.table) break;
      if (footnoteStart.test(line.text)) cut = i;
    }
    for (const line of page.slice(cut)) notes.add(line);
    page = [];
  };
  for (const line of lines) {
    if (page[0] && page[0].page !== line.page) closePage();
    page.push(line);
  }
  closePage();
  return notes;
}

function continues(previous: LayoutLine, line: LayoutLine): boolean {
  if (previous.table || line.table || sizeOf(previous) !== sizeOf(line) || bullet.test(line.text)) {
    return false;
  }
  return previous.page === line.page
    ? line.top - previous.top < paragraphGap * sizeOf(line)
    : !sentenceEnd.test(previous.text);
}

function paragraphsOf(lines: readonly LayoutLine[]): Unit[] {
  const paragraphs: Unit[] = [];
  let previous: LayoutLine | undefined;
  for (const line of lines) {
    const text = line.table ? joinCellLines(line.text) : line.text;
    const last = paragraphs.at(-1);
    if (last && previous && continues(previous, line)) {
      last.text = joinLine(last.text, text);
      last.pages.add(line.page);
    } else {
      paragraphs.push({ text, pages: new Set([line.page]) });
    }
    previous = line;
  }
  return paragraphs;
}

// Long text is cut between paragraphs or rows; a table repeats its header row in every part.
function partsOf(units: readonly Unit[], head: readonly string[] = []) {
  const groups: Unit[][] = [];
  let current: Unit[] = [];
  const length = (group: readonly Unit[]) =>
    [...head, ...group.map((u) => u.text)].join('\n').length;
  for (const unit of units) {
    if (current.length > 0 && length([...current, unit]) > guideChunkLimit) {
      groups.push(current);
      current = [];
    }
    current.push(unit);
  }
  if (current.length > 0) groups.push(current);
  return groups.map((group) => ({
    body: [...head, ...group.map((u) => u.text)].join('\n'),
    pages: [...new Set(group.flatMap((u) => [...u.pages]))].sort((a, b) => a - b),
  }));
}

interface Section {
  readonly path: string;
  readonly lines: LayoutLine[];
  readonly indexable: boolean;
}

interface Table {
  readonly caption: string;
  readonly rows: LayoutLine[];
}

// A caption ("Tabla N." or "Figura N.", one or two small lines) names the table right after it;
// rows with no caption continue the table they follow, or else are text of the section.
function sectionDrafts(section: Section, notes: ReadonlySet<LayoutLine>): ChunkDraft[] {
  const flow = section.lines.filter((l) => !notes.has(l));
  const text: LayoutLine[] = [];
  const tables: Table[] = [];
  let captionLines: LayoutLine[] = [];
  let current: Table | undefined;
  for (const [i, line] of flow.entries()) {
    const sameCaption = (l: LayoutLine) => isSmall(l) && !l.table && l.page === line.page;
    if (!line.table && isSmall(line) && caption.test(line.text)) {
      const after = flow.slice(i + 1).find((l) => !sameCaption(l));
      if (after?.table) {
        captionLines = [line];
        continue;
      }
    }
    const first = captionLines[0];
    if (first && sameCaption(line) && line.page === first.page) {
      captionLines.push(line);
      continue;
    }
    if (line.table && (captionLines.length > 0 || current)) {
      if (captionLines.length > 0) {
        current = { caption: captionLines.map((l) => l.text).reduce(joinLine), rows: [] };
        tables.push(current);
        captionLines = [];
      }
      current?.rows.push(line);
      continue;
    }
    current = undefined;
    text.push(line);
  }
  const { path, indexable } = section;
  const notesOf = section.lines.filter((l) => notes.has(l));
  const drafts = partsOf([...paragraphsOf(text), ...paragraphsOf(notesOf)]).map((part) => ({
    path,
    indexable,
    ...part,
  }));
  for (const table of tables) {
    const header = table.rows.find((r) => r.table?.header);
    const head = header ? [joinCellLines(header.text)] : [];
    const rows = table.rows.filter((r) => !(r.table?.header && r.text === header?.text));
    const units = rows.map((r) => ({ text: joinCellLines(r.text), pages: new Set([r.page]) }));
    for (const part of partsOf(units, head)) {
      drafts.push({ path: `${path} › ${table.caption}`, indexable, ...part });
    }
  }
  return drafts;
}

// "Capítulo 3" + "Dominio III - …" is one level-1 title; a number gets its final dot ("3.2" →
// "3.2.") and a title loses its own.
function titleOf(lines: readonly LayoutLine[]): string {
  const [first = '', ...rest] = lines.map((l) => l.text);
  if (chapter.test(first) && rest.length > 0) return `${first}. ${rest.join(' ')}`;
  const text = lines.map((l) => l.text).reduce(joinLine);
  const found = numbered.exec(text);
  return (found ? `${found[1] ?? ''}. ${found[2] ?? ''}` : text).replace(/\.$/, '');
}

interface Block {
  readonly lines: LayoutLine[];
  readonly canTitle: boolean;
}

function blocksOf(lines: readonly LayoutLine[], notes: ReadonlySet<LayoutLine>): Block[] {
  const blocks: Block[] = [];
  for (const line of lines) {
    const canTitle = !line.table && !notes.has(line) && sizeOf(line) >= minTitle;
    const last = blocks.at(-1);
    const previous = last?.lines.at(-1);
    if (
      last?.canTitle &&
      canTitle &&
      previous?.page === line.page &&
      sizeOf(previous) === sizeOf(line) &&
      (isLarge(line) || line.top - previous.top < titleGap)
    ) {
      last.lines.push(line);
    } else {
      blocks.push({ lines: [line], canTitle });
    }
  }
  return blocks;
}

// The body runs from the large "Introducción" to the large "Anexos"; what lies before and after
// (cover, credits, contents, annexes, references) is kept without vector.
export function chunkGuide(
  document: { readonly title: string },
  layout: readonly LayoutLine[],
): DocumentChunk[] {
  const lines = layout.filter((l) => !(isSmall(l) && footnoteCall.test(l.text)));
  const notes = footnotesOf(lines);
  const found = lines.findIndex((l) => isLarge(l) && l.text === 'Introducción');
  const start = found === -1 ? lines.length : found;
  const ending = lines.findIndex((l, i) => i > start && isLarge(l) && l.text === 'Anexos');
  const end = ending === -1 ? lines.length : ending;

  const sections: Section[] = [
    { path: frontMatter, lines: lines.slice(0, start), indexable: false },
  ];
  let level1: string | undefined;
  let level2: string | undefined;
  let current: Section | undefined;
  for (const block of blocksOf(lines.slice(start, end), notes)) {
    const [first] = block.lines;
    if (first && block.canTitle && (isLarge(first) || block.lines.length <= 2)) {
      const title = titleOf(block.lines);
      if (isLarge(first)) {
        level1 = title;
        level2 = undefined;
      } else if (sizeOf(first) >= sectionTitle) {
        level2 = title;
      }
      const path = isLarge(first) || title === level2 ? [level1, level2] : [level1, level2, title];
      current = { path: path.filter(Boolean).join(' › '), lines: [], indexable: true };
      sections.push(current);
      continue;
    }
    current?.lines.push(...block.lines);
  }
  sections.push({ path: backMatter, lines: lines.slice(end), indexable: false });
  return numberedChunks(
    document,
    sections.flatMap((s) => sectionDrafts(s, notes)),
  );
}
