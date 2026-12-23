import type { CorpusLocator } from './citation.ts';

export type ComparedUnit =
  | { readonly kind: 'article'; readonly article: string }
  | { readonly kind: 'section'; readonly section: 'preamble' | 'closing' }
  | { readonly kind: 'document_section'; readonly path: string };

export const unitChanges = ['added', 'changed', 'removed', 'same'] as const;
export type UnitChange = (typeof unitChanges)[number];

export interface UnitComparison {
  readonly unit: ComparedUnit;
  readonly change: UnitChange;
  readonly before?: string;
  readonly after?: string;
}

interface ComparableChunk {
  readonly locator: CorpusLocator;
  readonly body: string;
}

// Coarser than a citation: the literals of an article are read together, and pages are left out
// because a new edition moves them without changing the text.
function unitOf(locator: CorpusLocator): ComparedUnit {
  switch (locator.kind) {
    case 'article':
      return { kind: 'article', article: locator.article };
    case 'section':
      return { kind: 'section', section: locator.section };
    case 'document_section':
      return { kind: 'document_section', path: locator.path };
  }
}

function textByUnit(chunks: readonly ComparableChunk[]) {
  const units = new Map<string, { unit: ComparedUnit; text: string }>();
  for (const { locator, body } of chunks) {
    const unit = unitOf(locator);
    const key = JSON.stringify(unit);
    const known = units.get(key);
    units.set(key, { unit, text: known ? `${known.text}\n${body}` : body });
  }
  return units;
}

// In the order of the candidate; what it no longer has goes last.
export function compareVersions(
  base: readonly ComparableChunk[],
  candidate: readonly ComparableChunk[],
): UnitComparison[] {
  const before = textByUnit(base);
  const after = textByUnit(candidate);
  const present = [...after].map(([key, { unit, text }]): UnitComparison => {
    const previous = before.get(key);
    if (!previous) return { unit, change: 'added', after: text };
    const change = previous.text === text ? 'same' : 'changed';
    return { unit, change, before: previous.text, after: text };
  });
  const removed = [...before]
    .filter(([key]) => !after.has(key))
    .map(([, { unit, text }]): UnitComparison => ({ unit, change: 'removed', before: text }));
  return [...present, ...removed];
}
