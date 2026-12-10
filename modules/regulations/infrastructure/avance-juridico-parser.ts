import { createHash } from 'node:crypto';
import { err, ok } from '@app/kernel/result';
import {
  type FetchedSource,
  paragraphOf,
  type ParseFailure,
  type RegulationArticle,
  type RegulationParagraph,
  type RegulationParser,
} from '../application/index.ts';

// Markup of the publisher behind the official normograms (Cancillería and others): the text
// sits between two comments, articles are named anchors and structure headings are centered.
const startMarker = '<!--Inicio documento-->';
const endMarker = '<!--Fin documento-->';
const paragraphTag = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
const namedAnchor = /<a\b[^>]*\bname="[^"]*"[^>]*>([\s\S]*?)<\/a>/i;
const articleHeading = /^ART[ÍI]CULO\s+(\d+(?:\.\d+)*)[oº°]?\.?\s*(.*)$/;
const compiledHeading = /^[“"]?Art[íi]culo\s+(\d+(?:\.\d+){2,})\.?(?:\s|$)/;
const compiledMention = /art[íi]culo\s+(\d+(?:\.\d+){2,})/gi;
const openingQuote = /^[“"]/;
const closingStart = /^(Publ[íi]quese|Comun[íi]quese)/;
const updatedOn = /[ÚU]ltima actualizaci[óo]n:\s*(\d{1,2}) de (\p{L}+) de (\d{4})/u;
const months = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

const namedEntities: Record<string, string> = {
  aacute: 'á',
  eacute: 'é',
  iacute: 'í',
  oacute: 'ó',
  uacute: 'ú',
  Aacute: 'Á',
  Eacute: 'É',
  Iacute: 'Í',
  Oacute: 'Ó',
  Uacute: 'Ú',
  agrave: 'à',
  egrave: 'è',
  ograve: 'ò',
  ntilde: 'ñ',
  Ntilde: 'Ñ',
  uuml: 'ü',
  Uuml: 'Ü',
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  ordm: 'º',
  ordf: 'ª',
  deg: '°',
  laquo: '«',
  raquo: '»',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  iquest: '¿',
  iexcl: '¡',
  shy: '',
  middot: '·',
  sect: '§',
  copy: '©',
};

class UnknownEntity extends Error {}

// An unknown entity fails the whole parse: guessing would change the text that gets cited.
function decodeEntities(html: string): string {
  return html.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (_, name: string) => {
    if (/^#x/i.test(name)) return String.fromCodePoint(parseInt(name.slice(2), 16));
    if (name.startsWith('#')) return String.fromCodePoint(Number(name.slice(1)));
    const decoded = namedEntities[name];
    if (decoded === undefined) throw new UnknownEntity(name);
    return decoded;
  });
}

const toText = (html: string) =>
  decodeEntities(html.replace(/<[^>]+>/g, ' '))
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:)])/g, '$1')
    .trim();

// The publisher sometimes repeats an article's text, the copy marking what case law touched.
const withoutNotes = (text: string) =>
  text
    .replace(/<[^<>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();

function decode({ bytes, contentType }: FetchedSource): string {
  const charset = /charset=([\w-]+)/i.exec(contentType)?.[1]?.toLowerCase();
  // WHATWG maps latin1 to windows-1252, a superset the publisher's pages fit in.
  return new TextDecoder(
    charset === 'utf-8' || charset === 'utf8' ? 'utf-8' : 'windows-1252',
  ).decode(bytes);
}

function publisherUpdatedOn(html: string): string | undefined {
  const match = updatedOn.exec(decodeEntities(html.replace(/<[^>]+>/g, ' ')));
  const month = months.indexOf(match?.[2]?.toLowerCase() ?? '') + 1;
  if (!match || month === 0) return undefined;
  return `${match[3] ?? ''}-${String(month).padStart(2, '0')}-${(match[1] ?? '').padStart(2, '0')}`;
}

interface Builder {
  number: string;
  title: string;
  intro: string;
  seen: Set<string>;
  segments: { quoted: boolean; compiledArticle?: string; paragraphs: RegulationParagraph[] }[];
}

// A decree writes another norm's text after its own: from an opening quote or a compiled
// "Artículo 2.2.x" line on, each such line opens a compiled article; before one, the article
// the intro names. Centered headings inside the quote are skipped like any structure heading.
function addToArticle(article: Builder, text: string): void {
  const current = article.segments.at(-1);
  const compiled = compiledHeading.exec(text)?.[1];
  if (current?.quoted && !compiled) {
    current.paragraphs.push(paragraphOf(text));
    return;
  }
  if (!current?.quoted && !compiled && !openingQuote.test(text)) {
    current?.paragraphs.push(paragraphOf(text));
    return;
  }
  const named = new Set([...article.intro.matchAll(compiledMention)].map((m) => m[1]));
  const fromIntro = !current?.quoted && named.size === 1 ? [...named][0] : undefined;
  const compiledArticle = compiled ?? fromIntro;
  article.segments.push({
    quoted: true,
    ...(compiledArticle ? { compiledArticle } : {}),
    paragraphs: [paragraphOf(text)],
  });
}

function parseBody(body: string) {
  const preamble: RegulationParagraph[] = [];
  const closing: RegulationParagraph[] = [];
  const articles: Builder[] = [];
  const texts: string[] = [];
  for (const match of body.matchAll(paragraphTag)) {
    const attributes = match[1] ?? '';
    const raw = match[2] ?? '';
    const text = toText(raw);
    if (!text) continue;
    const anchorText = toText(namedAnchor.exec(raw)?.[1] ?? '');
    const heading = text.startsWith(anchorText) ? articleHeading.exec(anchorText) : null;
    const current = articles.at(-1);
    if (!heading && closing.length === 0 && current?.seen.has(withoutNotes(text))) continue;
    texts.push(text);
    if (closing.length > 0 || (articles.length > 0 && closingStart.test(text))) {
      closing.push(paragraphOf(text));
    } else if (heading) {
      articles.push({
        number: heading[1] ?? '',
        title: (heading[2] ?? '').replace(/\.$/, '').trim(),
        intro: text,
        seen: new Set([withoutNotes(text.slice(anchorText.length))]),
        segments: [{ quoted: false, paragraphs: [paragraphOf(text)] }],
      });
    } else if (articles.length === 0) {
      preamble.push(paragraphOf(text));
    } else if (current && !/class="centrado"/i.test(attributes)) {
      current.seen.add(withoutNotes(text));
      addToArticle(current, text);
    }
  }
  return { preamble, closing, articles, texts };
}

export function createAvanceJuridicoParser(): RegulationParser {
  return {
    parse: (source) => {
      const html = decode(source);
      const start = html.indexOf(startMarker);
      const end = html.indexOf(endMarker);
      if (start < 0 || end < start) return err<ParseFailure>('markers_not_found');
      let parsed: ReturnType<typeof parseBody>;
      try {
        parsed = parseBody(html.slice(start + startMarker.length, end));
      } catch (error) {
        if (error instanceof UnknownEntity) return err<ParseFailure>('unknown_entity');
        throw error;
      }
      if (parsed.articles.length === 0) return err<ParseFailure>('no_articles');
      const articles: RegulationArticle[] = parsed.articles.map((a) => ({
        number: a.number,
        title: a.title,
        segments: a.segments,
      }));
      const updated = publisherUpdatedOn(html.slice(0, start) + html.slice(end));
      return ok({
        text: { preamble: parsed.preamble, articles, closing: parsed.closing },
        contentSha256: createHash('sha256').update(parsed.texts.join('\n')).digest('hex'),
        ...(updated ? { publisherUpdatedOn: updated } : {}),
      });
    },
  };
}
