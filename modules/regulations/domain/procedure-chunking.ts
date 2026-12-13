import {
  chunksOf,
  type DocumentChunk,
  type LayoutLine,
  type SectionDraft,
} from './document-layout.ts';

// Layout of the entity's PR-EM procedures (S0-03): top-level numerals in bold capitals, one
// definition per bold term and one activity per bold "N. Title:" inside the activity table.
// Activities are named by title because PR-EM-01 repeats the numbers 8 to 11.
const topSection = /^(\d+)\.\s+([A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑ ,\-–]+?):?$/;
const activity = /^(\d+)\.\s*(\S.*)$/;
const signature = /^(?:Elaborado|Revisado|Aprobado)\s+por/i;

const withoutColon = (value: string) => value.replace(/\s*:$/, '').trim();

const activityName = (number: string, parts: readonly string[]) =>
  `Actividad ${number} «${(parts.join(' ').split(':')[0] ?? '').replace(/\s+/g, ' ').trim()}»`;

interface Draft {
  readonly top: string;
  section: string;
  readonly lines: LayoutLine[];
  readonly indexable: boolean;
}

const sectionOf = ({ top, section, lines, indexable }: Draft): SectionDraft => ({
  path: section === top ? section : `${top} › ${section}`,
  lines,
  indexable,
});

// The signature block of a page (Revisado por / Aprobado por) is not part of the procedure.
function withoutSignatures(lines: readonly LayoutLine[]): LayoutLine[] {
  let skippedPage: number | undefined;
  return lines.filter((line) => {
    if (line.bold && signature.test(line.bold)) skippedPage = line.page;
    return line.page !== skippedPage;
  });
}

export function chunkProcedure(
  document: { readonly title: string },
  layout: readonly LayoutLine[],
): DocumentChunk[] {
  const drafts: Draft[] = [];
  let top = 'Encabezado';
  let pendingTitle: { draft: Draft; number: string; parts: string[] } | undefined;

  const open = (section: string, lines: LayoutLine[], indexable = true) => {
    const draft: Draft = { top, section, lines, indexable };
    drafts.push(draft);
    return draft;
  };

  for (const line of withoutSignatures(layout)) {
    const bold = line.column === 'main' ? (line.bold?.trim() ?? null) : null;

    if (pendingTitle && line.column === 'main') {
      if (bold) pendingTitle.parts.push(bold);
      if (!bold || bold.includes(':')) {
        pendingTitle.draft.section = activityName(pendingTitle.number, pendingTitle.parts);
        pendingTitle = undefined;
      }
    }

    const heading =
      bold && withoutColon(bold) === withoutColon(line.text)
        ? topSection.exec(withoutColon(bold))
        : null;
    if (heading) {
      top = `${heading[1] ?? ''}. ${(heading[2] ?? '').trim()}`;
      open(top, [line]);
      continue;
    }

    const step = bold && /CONTENIDO/.test(top) ? activity.exec(bold) : null;
    if (step) {
      const number = step[1] ?? '';
      const parts = [step[2] ?? ''];
      const draft = open('', [line]);
      if (bold?.includes(':')) draft.section = activityName(number, parts);
      else pendingTitle = { draft, number, parts };
      continue;
    }

    const afterBold = bold ? line.text.slice(bold.length).trimStart() : '';
    const isTerm = bold && (/[:.]$/.test(bold) || /^[:.]/.test(afterBold));
    if (isTerm && /DEFINICIONES/.test(top)) {
      open(`Definición «${bold.replace(/[:.]$/, '').trim()}»`, [line]);
      continue;
    }

    const current = drafts.at(-1) ?? open(top, [], false);
    current.lines.push(line);
  }

  return chunksOf(document, drafts.map(sectionOf));
}
