export type Locator =
  | {
      readonly kind: 'article';
      readonly article: string;
      readonly literal?: string;
      readonly numeral?: string;
      readonly compiledArticle?: string;
      readonly compiledIn?: string;
    }
  | { readonly kind: 'section'; readonly section: 'preamble' | 'closing' };

export interface CorpusCitation {
  readonly documentCode: string;
  readonly documentTitle: string;
  readonly versionId: string;
  readonly effectiveFrom: string;
  readonly locator: Locator;
  readonly sourceUrl: string;
  readonly quote: string;
}

const kindNames: Record<string, string> = {
  LEY: 'Ley',
  DEC: 'Decreto',
  RES: 'Resolución',
  ACU: 'Acuerdo',
};

// LEY-87-1993 → "Ley 87 de 1993"; a code without year (as read from a query) → "Ley 87".
export function documentName(code: string): string {
  const [kind = '', number = '', year] = code.split('-');
  return `${kindNames[kind] ?? kind} ${number}${year ? ` de ${year}` : ''}`;
}

const sectionNames = { preamble: 'preámbulo', closing: 'cierre' } as const;

export function formatCitation(
  citation: Pick<CorpusCitation, 'documentTitle' | 'locator'>,
): string {
  const { locator } = citation;
  if (locator.kind === 'section')
    return `${citation.documentTitle}, ${sectionNames[locator.section]}`;
  let where = `art. ${locator.article}`;
  if (locator.compiledArticle && locator.compiledIn) {
    where += ` (art. ${locator.compiledArticle} del ${documentName(locator.compiledIn)})`;
  }
  if (locator.numeral) where += `, num. ${locator.numeral}`;
  if (locator.literal) where += `, lit. ${locator.literal})`;
  return `${citation.documentTitle}, ${where}`;
}
