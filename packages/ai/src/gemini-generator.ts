import { ApiError, FinishReason, GoogleGenAI } from '@google/genai';
import { isDailyQuota, unansweredMessage } from './gemini-errors.ts';
import {
  GenerationError,
  type GenerateJsonRequest,
  type JsonGenerator,
  type JsonGeneratorOptions,
} from './json-generator.ts';

const invalid = (message: string) => new GenerationError('invalid_output', message);

// One request and no retries: a 503 spends the quota of the day too (S0-04).
export function createGeminiGenerator(options: JsonGeneratorOptions): JsonGenerator {
  const { apiKey, model, timeoutMs, baseUrl } = options;
  const client = new GoogleGenAI({
    apiKey,
    httpOptions: { timeout: timeoutMs, ...(baseUrl ? { baseUrl } : {}) },
  });

  const ask = async ({ instructions, input, schema }: GenerateJsonRequest) => {
    try {
      return await client.models.generateContent({
        model,
        contents: [{ role: 'user', parts: [{ text: input }] }],
        config: {
          systemInstruction: instructions,
          responseMimeType: 'application/json',
          responseJsonSchema: schema,
          abortSignal: AbortSignal.timeout(timeoutMs),
        },
      });
    } catch (error) {
      if (!(error instanceof ApiError)) {
        throw new GenerationError('unavailable', unansweredMessage(error, timeoutMs));
      }
      if (isDailyQuota(error)) {
        throw new GenerationError('quota_exhausted', 'The daily quota is spent');
      }
      throw new GenerationError('unavailable', `Gemini answered ${String(error.status)}`);
    }
  };

  return {
    generateJson: async (request) => {
      const response = await ask(request);
      const finishReason = response.candidates?.[0]?.finishReason;
      if (finishReason !== FinishReason.STOP) {
        throw invalid(`Gemini stopped with ${finishReason ?? 'no candidate'}`);
      }
      try {
        const output: unknown = JSON.parse(response.text ?? '');
        return { output, modelVersion: response.modelVersion ?? model };
      } catch {
        throw invalid('Gemini did not answer with JSON');
      }
    },
  };
}
