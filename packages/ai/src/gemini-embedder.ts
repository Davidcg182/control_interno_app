import { setTimeout as sleep } from 'node:timers/promises';
import { ApiError, GoogleGenAI } from '@google/genai';

export interface GeminiEmbedderOptions {
  apiKey: string;
  timeoutMs?: number;
  maxRetries?: number;
  retryDelayMs?: number;
  baseUrl?: string;
}

export interface GeminiEmbedder {
  readonly model: string;
  readonly dimensions: number;
  embedDocuments(
    documents: readonly { title: string; text: string }[],
    signal?: AbortSignal,
  ): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
}

const model = 'gemini-embedding-2';
const dimensions = 768;
const batchSize = 20;

// Messages carry the status only: never the key, the texts or the provider's body.
export class GeminiEmbeddingError extends Error {
  override readonly name: string = 'GeminiEmbeddingError';
}

// Apart from the quota of the minute: waiting does not help until the next day.
export class GeminiDailyQuotaError extends GeminiEmbeddingError {
  override readonly name = 'GeminiDailyQuotaError';
}

// The SDK leaves the provider's body in the message. Gemini names each quota in its quotaId, as
// in EmbedContentRequestsPerDayPerUserPerProjectPerModel-FreeTier.
const isDailyQuota = ({ status, message }: ApiError) =>
  status === 429 && /"quotaId":"[^"]*PerDay/.test(message);

const cancelled = () => new GeminiEmbeddingError('The embedding was cancelled');

// Leaves early when the caller gives up; the loop then sees the signal before asking again.
const pause = (ms: number, signal: AbortSignal | undefined) =>
  sleep(ms, undefined, signal ? { signal } : {}).catch(() => undefined);

// A shorter vector of this model is a prefix of the full one but not unit length (S0-03).
function unitPrefix(values: readonly number[]): number[] {
  const prefix = values.slice(0, dimensions);
  const length = Math.hypot(...prefix);
  return prefix.map((v) => v / length);
}

// Model 2 takes the task in the text (prefixes), one content per text: S0-03 measured that
// several texts in one content collapse into a single vector.
export function createGeminiEmbedder(options: GeminiEmbedderOptions): GeminiEmbedder {
  const timeoutMs = options.timeoutMs ?? 20_000;
  const maxRetries = options.maxRetries ?? 6;
  const retryDelayMs = options.retryDelayMs ?? 5_000;
  const client = new GoogleGenAI({
    apiKey: options.apiKey,
    httpOptions: { timeout: timeoutMs, ...(options.baseUrl ? { baseUrl: options.baseUrl } : {}) },
  });

  async function embedBatch(
    texts: readonly string[],
    signal: AbortSignal | undefined,
  ): Promise<number[][]> {
    for (let attempt = 0; ; attempt++) {
      if (signal?.aborted) throw cancelled();
      const requestSignal = AbortSignal.any([
        AbortSignal.timeout(timeoutMs),
        ...(signal ? [signal] : []),
      ]);
      try {
        const response = await client.models.embedContent({
          model,
          contents: texts.map((text) => ({ role: 'user', parts: [{ text }] })),
          config: { outputDimensionality: dimensions, abortSignal: requestSignal },
        });
        const embeddings = response.embeddings ?? [];
        if (embeddings.length !== texts.length) {
          throw new GeminiEmbeddingError(
            `Gemini returned ${String(embeddings.length)} vectors for ${String(texts.length)} texts`,
          );
        }
        return embeddings.map((e) => unitPrefix(e.values ?? []));
      } catch (error) {
        if (error instanceof GeminiEmbeddingError) throw error;
        if (signal?.aborted) throw cancelled();
        if (error instanceof ApiError) {
          if (isDailyQuota(error)) throw new GeminiDailyQuotaError('The daily quota is spent');
          if (error.status === 429 && attempt < maxRetries) {
            await pause(Math.min(60_000, retryDelayMs * 2 ** attempt), signal);
            continue;
          }
          throw new GeminiEmbeddingError(`Gemini answered ${String(error.status)}`);
        }
        throw new GeminiEmbeddingError(
          error instanceof Error && /abort|timeout/i.test(`${error.name} ${error.message}`)
            ? `Gemini did not answer within ${String(timeoutMs)} ms`
            : 'Gemini could not be reached',
        );
      }
    }
  }

  async function embed(texts: readonly string[], signal?: AbortSignal): Promise<number[][]> {
    const vectors: number[][] = [];
    for (let i = 0; i < texts.length; i += batchSize) {
      vectors.push(...(await embedBatch(texts.slice(i, i + batchSize), signal)));
    }
    return vectors;
  }

  return {
    model,
    dimensions,
    embedDocuments: (documents, signal) =>
      embed(
        documents.map((d) => `title: ${d.title} | text: ${d.text}`),
        signal,
      ),
    embedQuery: async (text) => {
      const [vector] = await embed([`task: search result | query: ${text}`]);
      if (!vector) throw new GeminiEmbeddingError('Gemini returned no vector');
      return vector;
    },
  };
}
