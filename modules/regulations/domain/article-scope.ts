import { err, ok, type Result } from '@app/kernel/result';

// Which articles of a norm are loaded: titles, chapters or single articles, without final dot,
// sorted by number and none inside another. Empty is the whole norm.
export type ArticlePrefixes = readonly string[];

const articlePrefix = /^\d+(\.\d+)*\.?$/;

const isWithin = (number: string, prefix: string) =>
  number === prefix || number.startsWith(`${prefix}.`);

function byNumber(a: string, b: string): number {
  const [left, right] = [a.split('.').map(Number), b.split('.').map(Number)];
  const differing = left.findIndex((part, i) => part !== right[i]);
  return differing === -1
    ? left.length - right.length
    : (left[differing] ?? 0) - (right[differing] ?? -1);
}

export function normalizeArticlePrefixes(
  items: readonly string[],
): Result<string[], 'invalid_article_prefix'> {
  const trimmed = items.map((item) => item.trim());
  if (!trimmed.every((item) => articlePrefix.test(item))) return err('invalid_article_prefix');
  const unique = [...new Set(trimmed.map((item) => item.replace(/\.$/, '')))];
  return ok(
    unique
      .filter((item) => !unique.some((other) => other !== item && isWithin(item, other)))
      .sort(byNumber),
  );
}

export const coversArticle = (prefixes: ArticlePrefixes, number: string): boolean =>
  prefixes.length === 0 || prefixes.some((prefix) => isWithin(number, prefix));

export const sameArticlePrefixes = (a: ArticlePrefixes, b: ArticlePrefixes): boolean =>
  a.length === b.length && a.every((prefix, i) => prefix === b[i]);

export const prefixesWithoutArticle = (
  prefixes: ArticlePrefixes,
  numbers: readonly string[],
): string[] => prefixes.filter((prefix) => !numbers.some((number) => isWithin(number, prefix)));
