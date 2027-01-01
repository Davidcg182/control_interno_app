export interface GenerateJsonRequest {
  instructions: string;
  input: string;
  // JSON Schema. It guides the model and guarantees no value: the caller validates the output.
  schema: { type: 'object'; [keyword: string]: unknown };
}

export interface JsonGenerator {
  generateJson(request: GenerateJsonRequest): Promise<{ output: unknown; modelVersion: string }>;
}

export interface JsonGeneratorOptions {
  apiKey: string;
  model: string;
  timeoutMs: number;
  baseUrl?: string;
}

export type GenerationFailure = 'quota_exhausted' | 'unavailable' | 'invalid_output';

// The message says what happened without the key, the texts or the provider's body.
export class GenerationError extends Error {
  override readonly name = 'GenerationError';
  readonly reason: GenerationFailure;

  constructor(reason: GenerationFailure, message: string) {
    super(message);
    this.reason = reason;
  }
}
