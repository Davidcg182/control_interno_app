// A reference read from a query; document is a corpus code, maybe without its year (LEY-87),
// "GUIA" for the Guide named in words, or the code of an entity document (PR-EM-01) with the name
// of one of its activities. A section is the numeral of a guide ("5.2.4").
export interface Reference {
  readonly document?: string;
  readonly article?: string;
  readonly literal?: string;
  readonly numeral?: string;
  readonly activity?: string;
  readonly section?: string;
}

export interface ArticleCatalogEntry {
  readonly document: string;
  readonly article: string;
  readonly literal?: string;
  readonly numeral?: string;
  readonly compiledArticle?: string;
  readonly compiledIn?: string;
  readonly indexable: boolean;
}

// A guide's section is national (subject to the audit's selection); an entity document's is not.
export interface SectionCatalogEntry {
  readonly document: string;
  readonly section: string;
  readonly indexable: boolean;
  readonly national?: boolean;
}

export type CatalogEntry = ArticleCatalogEntry | SectionCatalogEntry;

export interface ArticleTarget {
  readonly document: string;
  readonly article: string;
  readonly literal?: string;
  readonly numeral?: string;
}

export interface SectionTarget {
  readonly document: string;
  readonly section: string;
}

export type ReferenceTarget = ArticleTarget | SectionTarget;

interface CatalogArticle {
  readonly literals: Set<string>;
  readonly numerals: Set<string>;
}

interface CatalogDocument {
  readonly articles: Map<string, CatalogArticle>;
  readonly redirects: Map<string, ArticleTarget[]>;
  readonly sections: string[];
  readonly national: boolean;
}

// Articles, literals, numerals and redirects of the effective versions, by document code.
export type ReferenceCatalog = ReadonlyMap<string, CatalogDocument>;

// A reference to something the effective corpus does not hold, to a norm the audit did not
// choose, or to a source retired on the date of the query.
export type MissingReference =
  | { readonly code: 'missing_document'; readonly document: string }
  | { readonly code: 'missing_section'; readonly document: string; readonly section: string }
  | { readonly code: 'retired'; readonly document: string; readonly retiredFrom: string }
  | { readonly code: 'outside_selection'; readonly document: string }
  | { readonly code: 'missing_article'; readonly document?: string; readonly article: string }
  | {
      readonly code: 'missing_literal';
      readonly document?: string;
      readonly article: string;
      readonly literal: string;
    }
  | {
      readonly code: 'missing_numeral';
      readonly document?: string;
      readonly article: string;
      readonly numeral: string;
    };

export type Resolution =
  | { status: 'found'; targets: ReferenceTarget[]; documents?: string[] }
  | { status: 'missing'; reason: MissingReference };

const norm =
  /\b(ley|decreto(?:[\s-]+ley)?|resoluci[oó]n|acuerdo)\s+(?:n[°ºo.]+\s*|n[úu]mero\s+)?(\d+)(?:\s+(?:de|del)\s+(?:\d{1,2}\s+de\s+\p{L}+\s+de\s+)?(\d{4}))?/iu;
const articleRef = /\b(?:art[íi]culos?|arts?\.?)\s*(\d+(?:\.\d+)*)/iu;
const literalRef = /\b(?:literal|lit\.?)\s*([a-zñ])(?![a-zñ])/iu;
const numeralRef = /\b(?:numeral|num\.?)\s*(\d{1,2})\b/iu;
const kindPrefix: Record<string, string> = {
  ley: 'LEY',
  decreto: 'DEC',
  resolución: 'RES',
  resolucion: 'RES',
  acuerdo: 'ACU',
};

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// PR-EM-01 also matches "PR EM 01", "pr-em-1": separators and leading zeros are optional.
const codePattern = (code: string) =>
  new RegExp(
    `(?<![\\p{L}\\d])${code
      .split('-')
      .map((part) => (/^\d+$/.test(part) ? `0*${String(Number(part))}` : escapeRegExp(part)))
      .join('[\\s_-]*')}(?![\\p{L}\\d])`,
    'iu',
  );

const guideMarker = 'GUIA';
const defaultGuide = 'GUIA-AUD-DAFP';
const guideCode = /\bGUIA(?:-[A-Z0-9]{1,6}){1,2}\b/;
const guideName = /\bgu[ií]a\s+(?:del\s+DAFP|de\s+auditor[ií]a)\b/iu;
const theGuide = /\bla\s+gu[ií]a\b/iu;
const sectionRef = /\b(?:numeral|secci[oó]n|num\.?)\s*(\d+(?:\.\d+)*)/iu;
const dottedNumber = /\b\d+(?:\.\d+)+\b/;

// "Guía del DAFP", "Guía de auditoría", its code, or "la Guía" next to a dotted number; a loose
// "guía" names nothing.
function guideReference(query: string): Reference | undefined {
  const code = guideCode.exec(query)?.[0];
  const dotted = articleRef.test(query) ? undefined : dottedNumber.exec(query)?.[0];
  if (!code && !guideName.test(query) && !(theGuide.test(query) && dotted)) return undefined;
  const section = sectionRef.exec(query)?.[1] ?? dotted;
  return { document: code ?? guideMarker, ...(section ? { section } : {}) };
}

const activityRef = /\bactividad\s+(?:[«"“]([^»"”]+)[»"”]|(.+))/iu;
const trailingWords =
  /(?:\s+(?:del|de\s+la|de|en\s+el|en\s+la|en|según|segun|procedimiento))+\s*$/iu;

function activityOf(query: string, codeMatch: RegExp | undefined): string | undefined {
  const found = activityRef.exec(query);
  if (!found) return undefined;
  if (found[1]) return found[1].trim();
  let rest = found[2] ?? '';
  if (codeMatch) rest = rest.replace(codeMatch, ' ');
  rest = rest
    .replace(/[¿?¡!.,;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return rest.replace(trailingWords, '').trim() || undefined;
}

// entityCodes are the codes of the entity's documents: only a known code is read, so a form
// code in the query (FO-EM-15) is not taken for a document.
export function parseReferences(query: string, entityCodes: readonly string[] = []): Reference[] {
  for (const code of entityCodes) {
    const pattern = codePattern(code);
    if (!pattern.test(query)) continue;
    const activity = activityOf(query, pattern);
    return [{ document: code, ...(activity ? { activity } : {}) }];
  }
  const guide = guideReference(query);
  if (guide) return [guide];
  const found = norm.exec(query);
  const article = articleRef.exec(query)?.[1];
  const literal = article ? literalRef.exec(query)?.[1]?.toLowerCase() : undefined;
  const numeral = article ? numeralRef.exec(query)?.[1] : undefined;
  let document: string | undefined;
  if (found) {
    const kind = (found[1] ?? '').toLowerCase().split(/[\s-]+/)[0] ?? '';
    document = [kindPrefix[kind], found[2], found[3]].filter(Boolean).join('-');
  }
  const reference: Reference = {
    ...(document ? { document } : {}),
    ...(article ? { article } : {}),
    ...(literal ? { literal } : {}),
    ...(numeral ? { numeral } : {}),
  };
  return Object.keys(reference).length > 0 ? [reference] : [];
}

export function buildReferenceCatalog(entries: readonly CatalogEntry[]): ReferenceCatalog {
  const catalog = new Map<string, CatalogDocument>();
  for (const entry of entries) {
    let document = catalog.get(entry.document);
    const national = !('section' in entry) || entry.national === true;
    if (!document) {
      document = { articles: new Map(), redirects: new Map(), sections: [], national };
      catalog.set(entry.document, document);
    }
    if ('section' in entry) {
      document.sections.push(entry.section);
      continue;
    }
    if (entry.compiledArticle && entry.compiledIn) {
      const redirects = document.redirects.get(entry.article) ?? [];
      if (!redirects.some((r) => r.article === entry.compiledArticle)) {
        redirects.push({ document: entry.compiledIn, article: entry.compiledArticle });
      }
      document.redirects.set(entry.article, redirects);
      continue;
    }
    const article = document.articles.get(entry.article) ?? {
      literals: new Set(),
      numerals: new Set(),
    };
    if (entry.literal) article.literals.add(entry.literal);
    if (entry.numeral) article.numerals.add(entry.numeral);
    document.articles.set(entry.article, article);
  }
  return catalog;
}

// "Ley 87" names the only Ley 87 the corpus has; with two years it stays unresolved. The Guide
// named in words is the only guide the audit chose, or the only one in the corpus.
function completeCode(
  code: string,
  known: readonly string[],
  selection: readonly string[] | undefined,
): string {
  if (code === guideMarker) {
    const guides = known.filter((key) => key.startsWith(`${guideMarker}-`));
    const chosen = guides.filter((key) => selection?.includes(key));
    const only = chosen.length === 1 ? chosen : guides.length === 1 ? guides : [];
    return only[0] ?? defaultGuide;
  }
  if (known.includes(code) || code.split('-').length !== 2) return code;
  const matches = known.filter((key) => key.startsWith(`${code}-`));
  return matches.length === 1 && matches[0] ? matches[0] : code;
}

const comparable = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

const activityTitle = /Actividad \d+ «([^»]+)»/;

function resolveActivity(document: string, entry: CatalogDocument, activity: string): Resolution {
  const wanted = comparable(activity);
  const targets = entry.sections
    .filter((section) => {
      const title = activityTitle.exec(section)?.[1];
      return title !== undefined && comparable(title).startsWith(wanted);
    })
    .map((section) => ({ document, section }));
  return targets.length > 0
    ? { status: 'found', targets }
    : { status: 'missing', reason: { code: 'missing_section', document, section: activity } };
}

// A guide's numeral is a section title that starts with it ("5.2." also finds 5.2.1 and its
// tables); its parts ("… (2)") are found too.
function resolveSection(document: string, entry: CatalogDocument, section: string): Resolution {
  const prefix = `${section}. `;
  const targets = entry.sections
    .filter((path) => path.split(' › ').some((title) => title.startsWith(prefix)))
    .map((path) => ({ document, section: path }));
  return targets.length > 0
    ? { status: 'found', targets }
    : { status: 'missing', reason: { code: 'missing_section', document, section } };
}

export interface ResolutionScope {
  // The national norms the audit chose; undefined means every norm of the corpus.
  readonly selection?: readonly string[];
  // Sources retired on the date of the query, with the date they were retired from.
  readonly retired?: ReadonlyMap<string, string>;
}

export function resolveReference(
  reference: Reference,
  catalog: ReferenceCatalog,
  scope: ResolutionScope = {},
): Resolution {
  const { selection, retired = new Map<string, string>() } = scope;
  const document = reference.document
    ? completeCode(reference.document, [...catalog.keys(), ...retired.keys()], selection)
    : undefined;
  const entry = document ? catalog.get(document) : undefined;
  if (reference.document && document && !entry) {
    const retiredFrom = retired.get(document);
    return {
      status: 'missing',
      reason: retiredFrom
        ? { code: 'retired', document, retiredFrom }
        : { code: 'missing_document', document },
    };
  }
  // The audit's selection limits the national sources; the entity's documents always take part.
  if (document && entry?.national && selection && !selection.includes(document)) {
    return { status: 'missing', reason: { code: 'outside_selection', document } };
  }
  if (document && entry && reference.section) {
    return resolveSection(document, entry, reference.section);
  }
  if (document && entry && reference.activity) {
    return resolveActivity(document, entry, reference.activity);
  }
  const { article, literal, numeral } = reference;
  if (!article)
    return { status: 'found', targets: [], ...(document ? { documents: [document] } : {}) };

  const inScope = (code: string) => !selection || selection.includes(code);
  const where = document ? { document } : {};
  const targets: ReferenceTarget[] = [];
  let articleFound = false;
  let missingMark: 'literal' | 'numeral' | undefined;
  let unloadedRedirect: ArticleTarget | undefined;
  for (const code of document ? [document] : [...catalog.keys()].filter(inScope)) {
    const entry = catalog.get(code);
    const redirects = entry?.redirects.get(article);
    if (redirects) {
      articleFound = true;
      const loaded = redirects.filter((r) => catalog.get(r.document)?.articles.has(r.article));
      targets.push(...loaded);
      unloadedRedirect ??= loaded.length === 0 ? redirects[0] : undefined;
      continue;
    }
    const found = entry?.articles.get(article);
    if (!found) continue;
    articleFound = true;
    if (literal && !found.literals.has(literal)) {
      missingMark ??= 'literal';
      continue;
    }
    if (numeral && !found.numerals.has(numeral)) {
      missingMark ??= 'numeral';
      continue;
    }
    targets.push({
      document: code,
      article,
      ...(literal ? { literal } : {}),
      ...(numeral ? { numeral } : {}),
    });
  }

  if (targets.length > 0) return { status: 'found', targets };
  if (unloadedRedirect)
    return { status: 'missing', reason: { code: 'missing_article', ...unloadedRedirect } };
  if (!articleFound)
    return { status: 'missing', reason: { code: 'missing_article', ...where, article } };
  if (missingMark === 'literal' && literal) {
    return { status: 'missing', reason: { code: 'missing_literal', ...where, article, literal } };
  }
  return {
    status: 'missing',
    reason: { code: 'missing_numeral', ...where, article, numeral: numeral ?? '' },
  };
}
