import type { ApiError } from '@google/genai';

// The SDK leaves the provider's body in the message. Gemini names each quota in its quotaId, as
// in EmbedContentRequestsPerDayPerUserPerProjectPerModel-FreeTier.
export const isDailyQuota = ({ status, message }: ApiError): boolean =>
  status === 429 && /"quotaId":"[^"]*PerDay/.test(message);

export const unansweredMessage = (error: unknown, timeoutMs: number): string =>
  error instanceof Error && /abort|timeout/i.test(`${error.name} ${error.message}`)
    ? `Gemini did not answer within ${String(timeoutMs)} ms`
    : 'Gemini could not be reached';
