import { type CorpusLocator, documentName } from './citation.ts';
import type { RegulationArticle, RegulationParagraph, RegulationText } from './regulation-text.ts';

export interface ChunkingSource {
  readonly code: string;
  readonly title: string;
  readonly articlePrefixes: readonly string[];
  readonly compilesInto?: string;
}

export interface CorpusChunk {
  readonly ordinal: number;
  readonly heading: string;
  readonly body: string;
  readonly locator: CorpusLocator;
  readonly indexable: boolean;
}

type Draft = Omit<CorpusChunk, 'ordinal'>;

const paragraphStart = /^PAR[ÁA]GRAFO/i;
const compilationSource = /^\([^()]*\b(?:Decreto|Ley)\b[^()]*\)\.?$/;
const bullet = /^[-–—]{1,2}\s/;
const publisherNote = /<[^<>]*>/g;
const leadingLabels =
  /^(?:ART[ÍI]CULO\s+[\d.]+[oº°]?\.?\s*(?:[^\p{Ll}<]*?\.)?|PAR[ÁA]GRAFO(?:\s+[\wº°]+)?\.|[a-zñ]\)|\d{1,2}\.)\s*/u;

// The notes the publisher adds (<Artículo modificado por…>, <sic>) stay in the quoted text
// but not in what the model reads: they would pull the chunk towards the modifying norms.
export function embeddingTextOf(text: string): string {
  return text
    .replace(publisherNote, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:)])/g, '$1')
    .trim();
}

// Repealed text keeps its chunk, so references still resolve, but nothing to retrieve.
const hasOwnText = (body: string) =>
  embeddingTextOf(body)
    .replace(leadingLabels, '')
    .replace(/^[\s.]+/, '').length > 0;

function sentenceCase(title: string): string {
  if (title !== title.toUpperCase()) return title;
  const lower = title.toLocaleLowerCase('es');
  return lower.charAt(0).toLocaleUpperCase('es') + lower.slice(1);
}

const bodyOf = (paragraphs: readonly RegulationParagraph[]) =>
  paragraphs.map((p) => p.text).join('\n');

type Mark = { readonly literal?: string; readonly numeral?: string };

interface Item {
  readonly texts: string[];
  readonly mark: Mark;
  readonly kind: 'text' | 'marked' | 'paragraph' | 'source';
  leadIn?: Item;
  hasChildren?: boolean;
}

const endsWithColon = (item: Item) => item.texts.at(-1)?.endsWith(':') ?? false;

// Introduction, each literal or numeral, and each PARÁGRAFO apart. The first kind of mark in a
// block is its list; the other kind nests under the item before it. A lead-in ending in ':'
// gives its text to the items under it and keeps no vector of its own.
function itemsOf(paragraphs: readonly RegulationParagraph[]): Item[] {
  const items: Item[] = [];
  let listKind: 'literal' | 'numeral' | undefined;
  let parent: Item | undefined;
  let block: Item | undefined;
  for (const paragraph of paragraphs) {
    const last = items.at(-1);
    const kind = paragraph.literal ? 'literal' : paragraph.numeral ? 'numeral' : undefined;
    if (compilationSource.test(paragraph.text)) {
      items.push({ texts: [paragraph.text], mark: {}, kind: 'source' });
    } else if (paragraphStart.test(paragraph.text)) {
      block = { texts: [paragraph.text], mark: {}, kind: 'paragraph' };
      items.push(block);
      listKind = undefined;
      parent = undefined;
    } else if (kind) {
      listKind ??= kind;
      const value = { [kind]: kind === 'literal' ? paragraph.literal : paragraph.numeral };
      const nested = kind !== listKind && parent !== undefined;
      const leadIn = nested ? parent : block;
      const item: Item = {
        texts: [paragraph.text],
        mark: nested ? { ...parent?.mark, ...value } : value,
        kind: 'marked',
      };
      if (leadIn && endsWithColon(leadIn)) {
        item.leadIn = leadIn;
        leadIn.hasChildren = true;
      }
      if (!nested) parent = item;
      items.push(item);
    } else if (last?.kind === 'marked' && (bullet.test(paragraph.text) || endsWithColon(last))) {
      last.texts.push(paragraph.text);
    } else if (last && (last.kind === 'text' || last.kind === 'paragraph')) {
      last.texts.push(paragraph.text);
    } else {
      items.push({ texts: [paragraph.text], mark: {}, kind: 'text' });
    }
  }
  return items;
}

function splitOwnText(
  paragraphs: readonly RegulationParagraph[],
  heading: string,
  article: string,
): Draft[] {
  return itemsOf(paragraphs).map((item) => {
    const body = item.texts.join('\n');
    const leadIn = item.leadIn ? embeddingTextOf(item.leadIn.texts.join(' ')) : undefined;
    return {
      heading: leadIn ? `${heading} — ${leadIn}` : heading,
      body,
      locator: { kind: 'article', article, ...item.mark },
      indexable: item.kind !== 'source' && !item.hasChildren && hasOwnText(body),
    };
  });
}

function articleHeading(source: ChunkingSource, article: RegulationArticle): string {
  const title = article.title ? `. ${sentenceCase(article.title)}` : '';
  return `${source.title} — Artículo ${article.number}${title}`;
}

// What a decree writes into the norm it compiles into is that norm's text, not the decree's:
// it keeps no vector and serves only to redirect a reference to the compiled article. The
// decree's own words that only introduce that text keep none either.
function chunkArticle(source: ChunkingSource, article: RegulationArticle): Draft[] {
  const heading = articleHeading(source, article);
  const { compilesInto } = source;
  if (!compilesInto) {
    return splitOwnText(
      article.segments.flatMap((s) => s.paragraphs),
      heading,
      article.number,
    );
  }
  return article.segments.flatMap((segment, i): Draft[] => {
    if (!segment.quoted) {
      const drafts = splitOwnText(segment.paragraphs, heading, article.number);
      const introducesCompiled = article.segments[i + 1]?.quoted ?? false;
      return introducesCompiled ? drafts.map((d) => ({ ...d, indexable: false })) : drafts;
    }
    const compiled = segment.compiledArticle;
    return [
      {
        heading: compiled
          ? `${heading} (${documentName(compilesInto)}, artículo ${compiled})`
          : heading,
        body: bodyOf(segment.paragraphs),
        locator: compiled
          ? {
              kind: 'article',
              article: article.number,
              compiledArticle: compiled,
              compiledIn: compilesInto,
            }
          : { kind: 'article', article: article.number },
        indexable: false,
      },
    ];
  });
}

export function chunkRegulation(source: ChunkingSource, text: RegulationText): CorpusChunk[] {
  const inScope = (article: RegulationArticle) =>
    source.articlePrefixes.length === 0 ||
    source.articlePrefixes.some((prefix) => article.number.startsWith(prefix));
  const section = (
    section: 'preamble' | 'closing',
    paragraphs: readonly RegulationParagraph[],
  ): Draft[] =>
    paragraphs.length === 0
      ? []
      : [
          {
            heading: source.title,
            body: bodyOf(paragraphs),
            locator: { kind: 'section', section },
            indexable: false,
          },
        ];

  return [
    ...section('preamble', text.preamble),
    ...text.articles.filter(inScope).flatMap((article) => chunkArticle(source, article)),
    ...section('closing', text.closing),
  ].map((draft, ordinal) => ({ ordinal, ...draft }));
}
