import { GeminiDailyQuotaError, type GeminiEmbedder } from '@app/ai/gemini-embedder';
import { err, ok } from '@app/kernel/result';
import type { EmbeddingModel } from '../application/index.ts';

// The provider's failures collapse into two closed reasons, because only a spent daily quota makes
// trying again useless. The use case never sees the cause itself: onFailure gets it for the log.
export function createGeminiEmbeddingModel(
  embedder: GeminiEmbedder,
  onFailure?: (error: unknown) => void,
): EmbeddingModel {
  const guarded = async <T>(call: () => Promise<T>) => {
    try {
      return ok(await call());
    } catch (error) {
      onFailure?.(error);
      return err(
        error instanceof GeminiDailyQuotaError
          ? ('embedding_quota_exhausted' as const)
          : ('embedding_unavailable' as const),
      );
    }
  };
  return {
    model: embedder.model,
    dimensions: embedder.dimensions,
    embedDocuments: (inputs, signal) => guarded(() => embedder.embedDocuments(inputs, signal)),
    embedQuery: (text) => guarded(() => embedder.embedQuery(text)),
  };
}
