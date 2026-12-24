import { ok, type Result } from '@app/kernel/result';
import type { CorpusChunk } from '../domain/chunking.ts';
import type { CorpusRepository, EmbeddingModel } from './ports.ts';

// The vectors of the chunks, in their order. Only the texts the source never had reach the model:
// its daily quota is small. textOf must depend on the body alone, or a stored vector would be of
// another text.
export async function embedMissing(
  deps: { corpus: CorpusRepository; embedder: EmbeddingModel },
  sourceId: string,
  chunks: readonly CorpusChunk[],
  textOf: (body: string) => string,
  signal?: AbortSignal,
): Promise<Result<(readonly number[])[], 'embedding_unavailable'>> {
  const { corpus, embedder } = deps;
  const known = await corpus.findEmbeddings(sourceId, embedder.model, chunks);
  const missing = chunks.filter((_chunk, i) => !known[i]);
  if (missing.length === 0) return ok(known.filter((vector) => vector !== null));
  const embedded = await embedder.embedDocuments(
    missing.map((c) => ({ title: c.heading, text: textOf(c.body) })),
    signal,
  );
  if (!embedded.ok) return embedded;
  const added = new Map(missing.map((chunk, i) => [chunk, embedded.value[i]]));
  return ok(
    chunks.map((chunk, i) => {
      const vector = known[i] ?? added.get(chunk);
      if (!vector) throw new Error('The model returned fewer vectors than texts');
      return vector;
    }),
  );
}
