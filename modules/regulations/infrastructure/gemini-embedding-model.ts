import type { GeminiEmbedder } from '@app/ai/gemini-embedder';
import { err, ok } from '@app/kernel/result';
import type { EmbeddingModel } from '../application/index.ts';

// The provider's failures (quota, timeout, network) collapse into one closed reason: the use case
// fails closed and never sees the cause, which the embedder keeps free of the key and the texts.
export function createGeminiEmbeddingModel(embedder: GeminiEmbedder): EmbeddingModel {
  const guarded = async <T>(call: () => Promise<T>) => {
    try {
      return ok(await call());
    } catch {
      return err('embedding_unavailable' as const);
    }
  };
  return {
    model: embedder.model,
    dimensions: embedder.dimensions,
    embedDocuments: (inputs, signal) => guarded(() => embedder.embedDocuments(inputs, signal)),
    embedQuery: (text) => guarded(() => embedder.embedQuery(text)),
  };
}
