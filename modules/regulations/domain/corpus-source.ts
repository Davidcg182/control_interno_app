import { err, ok, type Result } from '@app/kernel/result';

// A guide enters from its PDF file, a law or decree from its published page.
export const corpusSourceKinds = ['law', 'decree', 'guide'] as const;
export type CorpusSourceKind = (typeof corpusSourceKinds)[number];

export type CorpusSourceError =
  | 'invalid_code'
  | 'invalid_title'
  | 'invalid_kind'
  | 'invalid_url'
  | 'invalid_article_prefix'
  | 'invalid_compiles_into';

export interface CorpusSource {
  readonly id: string;
  readonly code: string;
  readonly title: string;
  readonly kind: CorpusSourceKind;
  readonly url: string;
  readonly articlePrefixes: readonly string[];
  readonly compilesInto?: string;
}

export const corpusSourceCode = /^((LEY|DEC)-\d{1,5}-\d{4}|GUIA(-[A-Z0-9]{1,6}){1,2})$/;
const articlePrefix = /^\d+(\.\d+)*\.$/;
const kindOfPrefix = { LEY: 'law', DEC: 'decree', GUIA: 'guide' } as const;

function isHttpsUrl(text: string): boolean {
  try {
    return new URL(text).protocol === 'https:';
  } catch {
    return false;
  }
}

export function createCorpusSource(input: {
  id: string;
  code: string;
  title: string;
  kind: string;
  url: string;
  articlePrefixes?: readonly string[];
  compilesInto?: string;
}): Result<CorpusSource, CorpusSourceError> {
  if (!corpusSourceCode.test(input.code)) return err('invalid_code');
  const title = input.title.trim();
  if (title.length < 1 || title.length > 200) return err('invalid_title');
  const prefix = input.code.split('-')[0] as keyof typeof kindOfPrefix;
  const kind = kindOfPrefix[prefix];
  if (input.kind !== kind) return err('invalid_kind');
  if (!isHttpsUrl(input.url)) return err('invalid_url');
  const articlePrefixes = input.articlePrefixes ?? [];
  if (
    (kind === 'guide' && articlePrefixes.length > 0) ||
    !articlePrefixes.every((p) => articlePrefix.test(p))
  ) {
    return err('invalid_article_prefix');
  }
  const { compilesInto } = input;
  if (compilesInto !== undefined) {
    if (
      input.kind !== 'decree' ||
      compilesInto === input.code ||
      !compilesInto.startsWith('DEC-')
    ) {
      return err('invalid_compiles_into');
    }
  }
  return ok({
    id: input.id,
    code: input.code,
    title,
    kind,
    url: input.url,
    articlePrefixes: [...articlePrefixes],
    ...(compilesInto ? { compilesInto } : {}),
  });
}

export const sameSource = (a: CorpusSource, b: CorpusSource): boolean =>
  a.code === b.code &&
  a.title === b.title &&
  a.kind === b.kind &&
  a.url === b.url &&
  a.compilesInto === b.compilesInto &&
  a.articlePrefixes.join('|') === b.articlePrefixes.join('|');
