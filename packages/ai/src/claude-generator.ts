import Anthropic from '@anthropic-ai/sdk';
import { jsonSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/json-schema';
import { EnforcedSpendLimitReachedError } from '@anthropic-ai/sdk/resources/shared';
import {
  GenerationError,
  type GenerateJsonRequest,
  type JsonGenerator,
  type JsonGeneratorOptions,
} from './json-generator.ts';

const invalid = (message: string) => new GenerationError('invalid_output', message);

// Three ways to run out, and two come as a bad request without a code: only the message tells them
// from a mistake of ours. If it changes, the failure is told as a passing one.
const outOfCreditMessage =
  /credit balance is too low|reached your specified (?:workspace )?API usage limits/i;
const isOutOfCredit = (error: { type: string | null; message: string }): boolean =>
  error.type === 'billing_error' ||
  error instanceof EnforcedSpendLimitReachedError ||
  (error.type === 'invalid_request_error' && outOfCreditMessage.test(error.message));

// One request and no retries, as with Gemini: whoever asked decides whether to pay for another.
export function createClaudeGenerator(options: JsonGeneratorOptions): JsonGenerator {
  const { apiKey, model, timeoutMs, baseUrl } = options;
  const client = new Anthropic({
    apiKey,
    timeout: timeoutMs,
    maxRetries: 0,
    ...(baseUrl ? { baseURL: baseUrl } : {}),
  });

  const ask = async ({ instructions, input, schema }: GenerateJsonRequest) => {
    const { type, schema: accepted } = jsonSchemaOutputFormat(schema);
    try {
      return await client.messages.create(
        {
          model,
          // Room for the thinking too, which counts as output.
          max_tokens: 16_000,
          system: instructions,
          messages: [{ role: 'user', content: input }],
          output_config: { effort: 'medium', format: { type, schema: accepted } },
        },
        { signal: AbortSignal.timeout(timeoutMs) },
      );
    } catch (error) {
      if (
        error instanceof Anthropic.APIConnectionTimeoutError ||
        error instanceof Anthropic.APIUserAbortError
      ) {
        throw new GenerationError(
          'unavailable',
          `Claude did not answer within ${String(timeoutMs)} ms`,
        );
      }
      if (!(error instanceof Anthropic.APIError) || error.status === undefined) {
        throw new GenerationError('unavailable', 'Claude could not be reached');
      }
      if (isOutOfCredit(error)) {
        throw new GenerationError('quota_exhausted', 'The credits or the spend limit ran out');
      }
      throw new GenerationError('unavailable', `Claude answered ${String(error.status)}`);
    }
  };

  return {
    generateJson: async (request) => {
      const response = await ask(request);
      if (response.stop_reason !== 'end_turn') {
        throw invalid(`Claude stopped with ${response.stop_reason ?? 'no reason'}`);
      }
      const text = response.content.findLast((block) => block.type === 'text')?.text ?? '';
      try {
        const output: unknown = JSON.parse(text);
        return { output, modelVersion: response.model };
      } catch {
        throw invalid('Claude did not answer with JSON');
      }
    },
  };
}
