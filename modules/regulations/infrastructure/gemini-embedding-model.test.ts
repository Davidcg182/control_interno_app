import { GeminiDailyQuotaError, type GeminiEmbedder } from '@app/ai/gemini-embedder';
import { describe, expect, it } from 'vitest';
import { createGeminiEmbeddingModel } from './gemini-embedding-model.ts';

const failing = (error: Error): GeminiEmbedder => ({
  model: 'a-model',
  dimensions: 3,
  embedDocuments: () => Promise.reject(error),
  embedQuery: () => Promise.reject(error),
});

describe('the embedding model on Gemini', () => {
  it.each([
    ['embedding_unavailable', new Error('Gemini answered 403')],
    ['embedding_quota_exhausted', new GeminiDailyQuotaError('spent')],
  ])('answers %s and says the cause to whoever logs it', async (reason, cause) => {
    const failures: unknown[] = [];
    const model = createGeminiEmbeddingModel(failing(cause), (error) => failures.push(error));

    expect(await model.embedQuery('a')).toEqual({ ok: false, error: reason });
    expect(failures).toEqual([cause]);
  });
});
