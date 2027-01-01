// What a text written by the model claims that can be checked: figures, dates and norms. Rewritten
// from the validator of S0-04; written numbers ("tres") are out of its reach.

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

const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

const normPatterns: readonly [RegExp, (kind: string, number: string) => string][] = [
  [
    /\b(ley|decreto|resolucion|acuerdo|circular|ordenanza|sentencia)(?:[ -]ley)?\s+(?:(?:n(?:o|ro|um)?\.?\s*º?|numero)\s*)?(\d+)(?:\s+del?\s+\d{4})?/g,
    (kind, number) => `${kind} ${number}`,
  ],
  [/\b(iso|ntc|iec|gtc)(?:[\s/-]*(?:iso|iec))*[\s-]*(\d+)(?::\d{4})?/g, (_, n) => `iso ${n}`],
  [/\b(articulos?|arts?\.)\s*(\d+(?:\.\d+)*)o?/g, (_, n) => `articulo ${n}`],
  [/\b(constitucion) (politica)/g, (kind) => kind],
];

const pad = (n: string | number) => String(n).padStart(2, '0');

const datePatterns: readonly [RegExp, (a: string, b: string, c?: string) => string][] = [
  [/\b(\d{4})-(\d{2})-(\d{2})\b/g, (year, month, day) => `${year}-${month}-${String(day)}`],
  [
    /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/g,
    (day, month, year) => `${String(year)}-${pad(month)}-${pad(day)}`,
  ],
  [
    new RegExp(`\\b(\\d{1,2}) de (${months.join('|')})(?: del? (\\d{4}))?`, 'g'),
    (day, month, year) => `${year ?? '-'}-${pad(months.indexOf(month) + 1)}-${pad(day)}`,
  ],
];

// Digits next to letters or hyphens are codes (PR-EM-01, v03), not figures.
const numberPattern = /(?<![\p{L}\p{N}\-/.,])\d+(?:[.,]\d+)*(?![\p{L}\p{N}-])/gu;

function canonicalNumber(raw: string): string {
  if (/^\d{1,3}([.,]\d{3})+$/.test(raw)) return String(Number(raw.replace(/[.,]/g, '')));
  if (/^\d+[.,]\d+$/.test(raw)) return String(Number(raw.replace(',', '.')));
  return String(Number(raw.replace(/\./g, '').replace(',', '.')));
}

function takeNorms(text: string): { norms: Set<string>; rest: string } {
  const norms = new Set<string>();
  let rest = fold(text);
  for (const [pattern, nameOf] of normPatterns) {
    rest = rest.replace(pattern, (_match, kind: string, number: string) => {
      norms.add(nameOf(kind, number));
      return ' ';
    });
  }
  return { norms, rest };
}

/** The norms and articles a text names, in one form whatever way they are written. */
export const normsIn = (text: string): Set<string> => takeNorms(text).norms;

/** Its figures and dates, in one form; neither codes nor the numbers of a norm. */
export function figuresIn(text: string): Set<string> {
  const figures = new Set<string>();
  let { rest } = takeNorms(text);
  for (const [pattern, toIso] of datePatterns) {
    rest = rest.replace(pattern, (_match, a: string, b: string, c?: string) => {
      figures.add(toIso(a, b, c));
      return ' ';
    });
  }
  rest = rest.replace(/\bversion\s+\d+/g, ' ');
  for (const [raw] of rest.matchAll(numberPattern)) figures.add(canonicalNumber(raw));
  return figures;
}

/** The years a text names, apart from those of a norm. */
export const yearsIn = (text: string): string[] =>
  takeNorms(text).rest.match(/(?<![\d.,])(?:19|20)\d{2}(?![\d.,]*\d)/g) ?? [];

// A source with a full date also backs its year, and its day without the year.
const backedFigures = (sources: readonly string[]) =>
  new Set(
    sources
      .flatMap((source) => [...figuresIn(source)])
      .flatMap((figure) => {
        const [, year, day] = /^(\d{4})-(\d{2}-\d{2})$/.exec(figure) ?? [];
        return year && day ? [figure, year, `--${day}`] : [figure];
      }),
  );

/** Whether every figure of a text is in one of the sources. */
export function figuresAreIn(text: string, sources: readonly string[]): boolean {
  const backed = backedFigures(sources);
  return [...figuresIn(text)].every((figure) => backed.has(figure));
}
