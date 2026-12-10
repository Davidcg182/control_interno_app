// A reference read from a query; document is a corpus code, maybe without its year (LEY-87).
export interface Reference {
  readonly document?: string;
  readonly article?: string;
  readonly literal?: string;
  readonly numeral?: string;
}

export interface CatalogEntry {
  readonly document: string;
  readonly article: string;
  readonly literal?: string;
  readonly numeral?: string;
  readonly compiledArticle?: string;
  readonly compiledIn?: string;
  readonly indexable: boolean;
}

export interface ReferenceTarget {
  readonly document: string;
  readonly article: string;
  readonly literal?: string;
  readonly numeral?: string;
}

interface CatalogArticle {
  readonly literals: Set<string>;
  readonly numerals: Set<string>;
}

interface CatalogDocument {
  readonly articles: Map<string, CatalogArticle>;
  readonly redirects: Map<string, ReferenceTarget[]>;
}

// Articles, literals, numerals and redirects of the effective versions, by document code.
export type ReferenceCatalog = ReadonlyMap<string, CatalogDocument>;

// A reference to a norm, article, literal or numeral the effective corpus does not hold.
export type MissingReference =
  | { readonly code: 'missing_document'; readonly document: string }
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

export function parseReferences(query: string): Reference[] {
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
    if (!document) {
      document = { articles: new Map(), redirects: new Map() };
      catalog.set(entry.document, document);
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

// "Ley 87" names the only Ley 87 the corpus has; with two years it stays unresolved.
function completeYear(code: string, catalog: ReferenceCatalog): string {
  if (catalog.has(code) || code.split('-').length !== 2) return code;
  const matches = [...catalog.keys()].filter((key) => key.startsWith(`${code}-`));
  return matches.length === 1 && matches[0] ? matches[0] : code;
}

export function resolveReference(reference: Reference, catalog: ReferenceCatalog): Resolution {
  const document = reference.document ? completeYear(reference.document, catalog) : undefined;
  if (reference.document && document && !catalog.has(document)) {
    return {
      status: 'missing',
      reason: { code: 'missing_document', document: reference.document },
    };
  }
  const { article, literal, numeral } = reference;
  if (!article)
    return { status: 'found', targets: [], ...(document ? { documents: [document] } : {}) };

  const scope = document ? { document } : {};
  const targets: ReferenceTarget[] = [];
  let articleFound = false;
  let missingMark: 'literal' | 'numeral' | undefined;
  let unloadedRedirect: ReferenceTarget | undefined;
  for (const code of document ? [document] : [...catalog.keys()]) {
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
    return { status: 'missing', reason: { code: 'missing_article', ...scope, article } };
  if (missingMark === 'literal' && literal) {
    return { status: 'missing', reason: { code: 'missing_literal', ...scope, article, literal } };
  }
  return {
    status: 'missing',
    reason: { code: 'missing_numeral', ...scope, article, numeral: numeral ?? '' },
  };
}
