// Publisher-neutral shape of a parsed norm: the parser fills it, chunking reads it.
export interface RegulationParagraph {
  readonly text: string;
  readonly literal?: string;
  readonly numeral?: string;
}

// A quoted segment is text the norm writes into another one (a compiled article it adds or
// changes); compiledArticle names it when the norm does.
export interface RegulationSegment {
  readonly quoted: boolean;
  readonly compiledArticle?: string;
  readonly paragraphs: readonly RegulationParagraph[];
}

export interface RegulationArticle {
  readonly number: string;
  readonly title: string;
  readonly segments: readonly RegulationSegment[];
}

export interface RegulationText {
  readonly preamble: readonly RegulationParagraph[];
  readonly articles: readonly RegulationArticle[];
  readonly closing: readonly RegulationParagraph[];
}

const literalStart = /^([a-zñ])\)\s/;
const numeralStart = /^(\d{1,2})\.\s+\S/;

export function paragraphOf(text: string): RegulationParagraph {
  const literal = literalStart.exec(text)?.[1];
  if (literal) return { text, literal };
  const numeral = numeralStart.exec(text)?.[1];
  return numeral ? { text, numeral } : { text };
}
