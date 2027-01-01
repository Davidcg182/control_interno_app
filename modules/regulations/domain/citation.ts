import type { DocumentSectionLocator } from './document-layout.ts';

// Where a national norm's chunk sits; a guide's or an entity document's in a document_section.
export type CorpusLocator =
  | {
      readonly kind: 'article';
      readonly article: string;
      readonly literal?: string;
      readonly numeral?: string;
      readonly compiledArticle?: string;
      readonly compiledIn?: string;
    }
  | { readonly kind: 'section'; readonly section: 'preamble' | 'closing' }
  | DocumentSectionLocator;

export type Locator = CorpusLocator;

export interface CorpusCitation {
  readonly documentCode: string;
  readonly documentTitle: string;
  readonly versionId: string;
  readonly effectiveFrom: string;
  readonly locator: Locator;
  // A national norm is cited with its official URL; an entity document with its file and the
  // version printed on it.
  readonly sourceUrl?: string;
  readonly officialVersion?: string;
  readonly sourceFile?: string;
  readonly quote: string;
}

const kindNames: Record<string, string> = {
  LEY: 'Ley',
  DEC: 'Decreto',
  RES: 'Resolución',
  ACU: 'Acuerdo',
};

// The Guide as a query names it ("GUIA", before its code is known) and by its code.
const guideNames: Record<string, string> = {
  GUIA: 'Guía del DAFP',
  'GUIA-AUD-DAFP': 'Guía del DAFP',
};

// LEY-87-1993 → "Ley 87 de 1993"; a code without year (as read from a query) → "Ley 87". An
// entity code (PR-EM-01) is its own name.
export function documentName(code: string): string {
  const guide = guideNames[code];
  if (guide) return guide;
  const [kind = '', number = '', year] = code.split('-');
  const name = kindNames[kind];
  if (!name || !/^\d+$/.test(number)) return code;
  return `${name} ${number}${year ? ` de ${year}` : ''}`;
}

// [1, 2, 3, 5] → "pp. 1-3, 5".
function pagesText(pages: readonly number[]): string {
  const ranges: [number, number][] = [];
  for (const page of pages) {
    const last = ranges.at(-1);
    if (last && page === last[1] + 1) last[1] = page;
    else ranges.push([page, page]);
  }
  const text = ranges.map(([a, b]) => (a === b ? String(a) : `${String(a)}-${String(b)}`));
  return `${pages.length === 1 ? 'p.' : 'pp.'} ${text.join(', ')}`;
}

const sectionNames = { preamble: 'preámbulo', closing: 'cierre' } as const;

// Where a citation points to inside its document: "art. 12, lit. e)".
export function formatLocation({ locator }: Pick<CorpusCitation, 'locator'>): string {
  if (locator.kind === 'document_section') return `${locator.path}, ${pagesText(locator.pages)}`;
  if (locator.kind === 'section') return sectionNames[locator.section];
  let where = `art. ${locator.article}`;
  if (locator.compiledArticle && locator.compiledIn) {
    where += ` (art. ${locator.compiledArticle} del ${documentName(locator.compiledIn)})`;
  }
  if (locator.numeral) where += `, num. ${locator.numeral}`;
  if (locator.literal) where += `, lit. ${locator.literal})`;
  return where;
}

// A national guide (it has a URL) is cited by its title, an entity document by its code.
export function formatCitation(
  citation: Pick<
    CorpusCitation,
    'documentCode' | 'documentTitle' | 'locator' | 'officialVersion' | 'sourceUrl'
  >,
): string {
  const location = formatLocation(citation);
  if (citation.locator.kind !== 'document_section') return `${citation.documentTitle}, ${location}`;
  const name = citation.sourceUrl ? citation.documentTitle : citation.documentCode;
  const version = citation.officialVersion ? ` v${citation.officialVersion}` : '';
  return `${name}${version}, ${location}`;
}
