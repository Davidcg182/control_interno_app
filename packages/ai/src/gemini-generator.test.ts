import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createGeminiGenerator } from './gemini-generator.ts';
import { GenerationError } from './json-generator.ts';

const apiKey = 'test-key-that-must-not-leak';
const model = 'gemini-4-hydrogen';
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

async function fakeGemini(reply: Reply) {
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

const answer = (text: string, finishReason = 'STOP') => ({
  status: 200,
  body: {
    candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason }],
    modelVersion: 'gemini-4-hydrogen-001',
  },
});

const schema = {
  type: 'object' as const,
  properties: { ok: { type: 'boolean' } },
  required: ['ok'],
};
const request = { instructions: 'Instrucciones reservadas', input: 'Objetivo reservado', schema };

const generate = (baseUrl: string, timeoutMs = 2_000) =>
  createGeminiGenerator({ apiKey, model, timeoutMs, baseUrl }).generateJson(request);

async function failureOf(reply: Reply, timeoutMs?: number) {
  const gemini = await fakeGemini(reply);
  const error = await generate(gemini.baseUrl, timeoutMs).then(
    () => undefined,
    (e: unknown) => e,
  );
  if (!(error instanceof GenerationError)) throw new Error('Expected a generation error');
  return { error, calls: gemini.received.length };
}

const quotaExceeded = (quotaId: string) => ({
  status: 429,
  body: {
    error: {
      code: 429,
      message: `Quota exceeded for ${request.input}`,
      details: [
        { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId }] },
      ],
    },
  },
});

describe('Gemini generator', () => {
  it('sends the instructions, the input and the schema, and gives back the parsed JSON', async () => {
    const gemini = await fakeGemini(answer('{"ok":true}'));

    const generated = await generate(gemini.baseUrl);

    expect(generated).toEqual({ output: { ok: true }, modelVersion: 'gemini-4-hydrogen-001' });
    expect(gemini.received).toHaveLength(1);
    expect(gemini.received[0]?.path).toMatch(/\/models\/gemini-4-hydrogen:generateContent$/);
    expect(gemini.received[0]?.headers['x-goog-api-key']).toBe(apiKey);
    expect(gemini.received[0]?.body).toMatchObject({
      contents: [{ role: 'user', parts: [{ text: request.input }] }],
      systemInstruction: { parts: [{ text: request.instructions }] },
      generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema },
    });
  });

  it.each([
    [
      'the quota of the day',
      quotaExceeded('GenerateRequestsPerDayPerProjectPerModel-FreeTier'),
      'quota_exhausted',
    ],
    [
      'the quota of the minute',
      quotaExceeded('GenerateRequestsPerMinutePerProjectPerModel-FreeTier'),
      'unavailable',
    ],
    ['an overloaded model', { status: 503, body: { error: { code: 503 } } }, 'unavailable'],
    ['a wrong key', { status: 400, body: { error: { code: 400 } } }, 'unavailable'],
    ['broken JSON', answer('{"ok":'), 'invalid_output'],
    ['an answer cut short', answer('{"ok":true}', 'MAX_TOKENS'), 'invalid_output'],
    ['a blocked answer', answer('', 'SAFETY'), 'invalid_output'],
    [
      'a blocked request',
      { status: 200, body: { promptFeedback: { blockReason: 'SAFETY' } } },
      'invalid_output',
    ],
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
    for (const reply of [
      quotaExceeded('GenerateRequestsPerMinute'),
      answer('texto reservado del modelo'),
    ]) {
      const { error } = await failureOf(reply);

      const everything = JSON.stringify([
        error.message,
        error.stack,
        error.cause,
        Object.entries(error),
      ]);
      expect(everything).not.toMatch(/reservad|test-key|Quota exceeded/);
    }
  });
});
