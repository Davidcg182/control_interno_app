import { ok, type Result } from '@app/kernel/result';
import type { EmbeddingFailure, EmbeddingModel } from './ports.ts';

interface EmbeddableChunk {
  readonly heading: string;
  readonly body: string;
}

// The vectors of the chunks, in their order. Only the texts without a stored vector reach the model:
// its daily quota is small. textOf must depend on the body alone, or a stored vector would be of
// another text.
export async function embedMissing(
  embedder: EmbeddingModel,
  findStored: (model: string) => Promise<(readonly number[] | null)[]>,
  chunks: readonly EmbeddableChunk[],
  textOf: (body: string) => string,
  signal?: AbortSignal,
): Promise<Result<(readonly number[])[], EmbeddingFailure>> {
  const known = await findStored(embedder.model);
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
