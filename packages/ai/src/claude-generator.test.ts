import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createClaudeGenerator } from './claude-generator.ts';
import { GenerationError } from './json-generator.ts';

const apiKey = 'test-key-that-must-not-leak';
const model = 'claude-sonnet-5-6';
const servers: Server[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

const readBody = (request: IncomingMessage) =>
  new Promise<string>((resolve) => {
    let data = '';
    request.on('data', (chunk: Buffer) => (data += chunk.toString()));
    request.on('end', () => {
      resolve(data);
    });
  });

type Reply = { status: number; body: unknown } | 'hang';

async function fakeClaude(reply: Reply) {
  const received: { path: string; headers: IncomingHttpHeaders; body: unknown }[] = [];
  const server = createServer((request, response) => {
    void readBody(request).then((raw) => {
      received.push({ path: request.url ?? '', headers: request.headers, body: JSON.parse(raw) });
      if (reply === 'hang') return;
      response.writeHead(reply.status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(reply.body));
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { baseUrl: `http://127.0.0.1:${String(port)}`, received };
}

const answer = (text: string, stopReason = 'end_turn') => ({
  status: 200,
  body: {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-sonnet-5-6',
    content: [
      { type: 'thinking', thinking: '', signature: 's' },
      { type: 'text', text },
    ],
    stop_reason: stopReason,
    usage: { input_tokens: 1, output_tokens: 1 },
  },
});

const failure = (
  status: number,
  type: string,
  details?: unknown,
  message = `Refused ${request.input}`,
) => ({ status, body: { type: 'error', error: { type, message, details } } });
const badRequest = (message: string) => failure(400, 'invalid_request_error', undefined, message);

const schema = {
  type: 'object' as const,
  properties: { ok: { type: 'array', items: { type: 'string' }, maxItems: 6 } },
  required: ['ok'],
};
const request = { instructions: 'Instrucciones reservadas', input: 'Objetivo reservado', schema };

const generate = (baseUrl: string, timeoutMs = 2_000) =>
  createClaudeGenerator({ apiKey, model, timeoutMs, baseUrl }).generateJson(request);

async function failureOf(reply: Reply, timeoutMs?: number) {
  const claude = await fakeClaude(reply);
  const error = await generate(claude.baseUrl, timeoutMs).then(
    () => undefined,
    (e: unknown) => e,
  );
  if (!(error instanceof GenerationError)) throw new Error('Expected a generation error');
  return { error, calls: claude.received.length };
}

describe('Claude generator', () => {
  it('sends the instructions, the input and a schema Claude takes, and gives back the JSON', async () => {
    const claude = await fakeClaude(answer('{"ok":["a"]}'));

    const generated = await generate(claude.baseUrl);

    expect(generated).toEqual({ output: { ok: ['a'] }, modelVersion: model });
    expect(claude.received).toHaveLength(1);
    expect(claude.received[0]?.path).toBe('/v1/messages');
    expect(claude.received[0]?.headers.authorization).toBe(`Bearer ${apiKey}`);
    expect(claude.received[0]?.body).toMatchObject({
      model,
      system: request.instructions,
      messages: [{ role: 'user', content: request.input }],
      output_config: {
        format: { type: 'json_schema', schema: { additionalProperties: false, required: ['ok'] } },
      },
    });
    // Claude answers 400 to this keyword as such; the SDK moves it to the description.
    expect(claude.received[0]?.body).not.toHaveProperty(
      'output_config.format.schema.properties.ok.maxItems',
    );
  });

  it.each([
    ['no credits left', failure(402, 'billing_error'), 'quota_exhausted'],
    [
      'the spend limit of the month',
      failure(429, 'rate_limit_error', { error_code: 'enforced_spend_limit_reached' }),
      'quota_exhausted',
    ],
    [
      'the limit the account set for itself',
      badRequest('You have reached your specified API usage limits. You will regain access on…'),
      'quota_exhausted',
    ],
    [
      'the limit of its workspace',
      badRequest('You have reached your specified workspace API usage limits.'),
      'quota_exhausted',
    ],
    [
      'an empty balance told as a bad request',
      badRequest('Your credit balance is too low to access the Anthropic API.'),
      'quota_exhausted',
    ],
    ['a bad request of ours', badRequest('max_tokens: too large'), 'unavailable'],
    ['too many requests', failure(429, 'rate_limit_error'), 'unavailable'],
    ['an overloaded model', failure(529, 'overloaded_error'), 'unavailable'],
    ['a wrong key', failure(401, 'authentication_error'), 'unavailable'],
    ['broken JSON', answer('{"ok":'), 'invalid_output'],
    ['an answer cut short', answer('{"ok":[]}', 'max_tokens'), 'invalid_output'],
    ['a refusal', answer('', 'refusal'), 'invalid_output'],
    ['another shape', answer('{"ok":[]}', 'schema_enforcement_failed'), 'invalid_output'],
  ] as const)('tells %s apart after a single request', async (_case, reply, reason) => {
    const { error, calls } = await failureOf(reply);

    expect(error.reason).toBe(reason);
    expect(calls).toBe(1);
  });

  it('gives up when nobody answers in time', async () => {
    const { error, calls } = await failureOf('hang', 50);

    expect(error.reason).toBe('unavailable');
    expect(error.message).toContain('50 ms');
    expect(calls).toBe(1);
  });

  it('never carries the key, the texts nor what the provider said', async () => {
    for (const reply of [failure(400, 'invalid_request_error'), answer('texto reservado')]) {
      const { error } = await failureOf(reply);

      const everything = JSON.stringify([
        error.message,
        error.stack,
        error.cause,
        Object.entries(error),
      ]);
      expect(everything).not.toMatch(/reservad|test-key|Refused/);
    }
  });
});
