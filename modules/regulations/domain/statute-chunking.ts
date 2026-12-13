import {
  chunksOf,
  type DocumentChunk,
  type LayoutLine,
  type SectionDraft,
} from './document-layout.ts';

// Layout of the entity's audit statute (`Estatuto de Auditoría Interna`): numerals "2.", "2.1."
// and "2.1.1." on a bold line of their own. A numbered bold line counts only if it continues the
// outline, so a numbered list item in bold ("1. Liderazgo estratégico") stays in its section.
const numeral = /^(\d+(?:\.\d+)*)\.?\s+(\S.*)$/;
const introduction = /^INTRODUCCI[OÓ]N$/i;
const frontMatter = 'Portada y contenido';

const isWholeBold = (line: LayoutLine) =>
  line.bold !== null && line.bold.replace(/\s+/g, '') === line.text.replace(/\s+/g, '');

const outlineOf = (text: string) => {
  const found = numeral.exec(text);
  if (!found) return undefined;
  return {
    numbers: (found[1] ?? '').split('.').map(Number),
    title: (found[2] ?? '').replace(/\.$/, '').trim(),
  };
};

// The next numeral is a child, a later sibling or a later sibling of an ancestor; a skipped number
// (a typo in the document) still counts, a smaller one does not.
function continuesOutline(stack: readonly number[][], numbers: readonly number[]): boolean {
  const level = numbers.length - 1;
  if (level > stack.length) return false;
  const parent = numbers.slice(0, -1);
  const deepest = stack.at(-1) ?? [];
  if (parent.some((n, i) => deepest[i] !== n)) return false;
  const previous = stack[level];
  return (numbers.at(-1) ?? 0) > (previous?.at(-1) ?? 0);
}

// The body starts at the last `INTRODUCCIÓN` before the first numeral (the table of contents
// lists it too), or at the first numeral; what comes before is the cover and the contents.
function bodyStart(lines: readonly LayoutLine[]): number {
  const first = lines.findIndex((l) => isWholeBold(l) && outlineOf(l.text)?.numbers[0] === 1);
  const end = first === -1 ? lines.length : first;
  for (let i = end - 1; i >= 0; i--) {
    const line = lines[i];
    if (line && isWholeBold(line) && introduction.test(line.text.trim())) return i;
  }
  return first === -1 ? 0 : first;
}

export function chunkStatute(
  document: { readonly title: string },
  layout: readonly LayoutLine[],
): DocumentChunk[] {
  const start = bodyStart(layout);
  const drafts: SectionDraft[] = [
    { path: frontMatter, lines: layout.slice(0, start), indexable: false },
  ];
  const stack: number[][] = [];
  const titles: string[] = [];
  let current: SectionDraft | undefined;

  for (const line of layout.slice(start)) {
    if (!current && introduction.test(line.text.trim())) {
      current = { path: line.text.trim(), lines: [], indexable: true };
      drafts.push(current);
      continue;
    }
    const outline = isWholeBold(line) ? outlineOf(line.text) : undefined;
    if (outline && continuesOutline(stack, outline.numbers)) {
      const level = outline.numbers.length - 1;
      stack.splice(level, Infinity, outline.numbers);
      titles.splice(level, Infinity, `${outline.numbers.join('.')}. ${outline.title}`);
      current = { path: titles.join(' › '), lines: [], indexable: true };
      drafts.push(current);
      continue;
    }
    if (!current) {
      current = { path: frontMatter, lines: [], indexable: false };
      drafts.push(current);
    }
    current.lines.push(line);
  }
  return chunksOf(document, drafts);
}
