import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { createCorpusSource, type CorpusSourceError, sameSource } from '../domain/corpus-source.ts';
import type { CorpusRepository, SourceFetcher } from './ports.ts';

export interface AddCorpusSourceInput {
  code: string;
  title: string;
  kind: string;
  url: string;
  articlePrefixes?: readonly string[];
  compilesInto?: string;
}

// Idempotent by code: the same data answers the stored source; other data is a conflict, never
// an overwrite (a changed URL or scope would silently change what versions mean).
export async function addCorpusSource(
  deps: { corpus: CorpusRepository; fetcher: SourceFetcher },
  input: AddCorpusSourceInput,
): Promise<
  Result<
    { sourceId: string; created: boolean },
    CorpusSourceError | 'source_host_not_allowed' | 'unknown_compiles_into' | 'source_conflict'
  >
> {
  const source = createCorpusSource({ ...input, id: newId() });
  if (!source.ok) return source;
  if (!deps.fetcher.isAllowed(source.value.url)) return err('source_host_not_allowed');
  const { compilesInto } = source.value;
  if (compilesInto && !(await deps.corpus.findSource(compilesInto))) {
    return err('unknown_compiles_into');
  }
  const existing = await deps.corpus.findSource(source.value.code);
  if (existing) {
    return sameSource(existing, source.value)
      ? ok({ sourceId: existing.id, created: false })
      : err('source_conflict');
  }
  await deps.corpus.saveSource(source.value);
  return ok({ sourceId: source.value.id, created: true });
}
