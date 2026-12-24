import type { CorpusVersion } from '../domain/corpus-version.ts';
import type { CorpusRepository, EmbeddingModel, RawSourceStore, StoredChunk } from './ports.ts';

// The raw copy goes right before the version: a failure between them leaves only a write-once
// orphan. When someone else stored the same text meanwhile, the answer is their version.
export async function saveCandidate(
  deps: { corpus: CorpusRepository; rawSources: RawSourceStore; embedder: EmbeddingModel },
  { version, chunks, bytes }: { version: CorpusVersion; chunks: StoredChunk[]; bytes: Uint8Array },
): Promise<{ status: 'created' | 'unchanged'; versionId: string }> {
  await deps.rawSources.put(version.rawObjectKey, bytes);
  if (await deps.corpus.saveVersion(version, chunks, deps.embedder.model)) {
    return { status: 'created', versionId: version.id };
  }
  const { sourceId, contentSha256, articlePrefixes } = version;
  const stored = await deps.corpus.findVersionByContent(sourceId, contentSha256, articlePrefixes);
  if (!stored) throw new Error('The store refused a version whose text it does not have');
  return { status: 'unchanged', versionId: stored.id };
}
