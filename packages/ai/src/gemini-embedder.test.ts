import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createGeminiEmbedder, GeminiDailyQuotaError } from './gemini-embedder.ts';

interface Received {
  path: string;
  apiKey: string | undefined;
  body: {
    requests: {
      model: string;
      content: { parts: { text: string }[] };
      outputDimensionality: number;
    }[];
  };
}

type Reply = (received: Received) => { status: number; body?: unknown } | 'hang';

const apiKey = 'test-key-that-must-not-leak';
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

// A vector longer than asked and not normalized, as a provider may return.
const rawVector = (seed: number) => Array.from({ length: 1536 }, (_, i) => ((i % 7) + seed) / 10);

const embeddingsFor = (received: Received) => ({
  status: 200,
  body: { embeddings: received.body.requests.map((_, i) => ({ values: rawVector(i) })) },
});

async function fakeGemini(reply: Reply = embeddingsFor) {
  const received: Received[] = [];
  const server = createServer((request, response) => {
    void readBody(request).then((raw) => {
      const entry: Received = {
        path: request.url ?? '',
        apiKey: request.headers['x-goog-api-key'] as string | undefined,
        body: JSON.parse(raw) as Received['body'],
      };
      received.push(entry);
      const answer = reply(entry);
      if (answer === 'hang') return;
      response.writeHead(answer.status, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify(answer.body ?? { error: { message: `bad request with ${raw}` } }),
      );
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { baseUrl: `http://127.0.0.1:${String(port)}`, received };
}

const norm = (v: readonly number[]) => Math.hypot(...v);

describe('Gemini embedder', () => {
  it('embeds documents with the title prefix, one content per text, in batches of 20', async () => {
    const gemini = await fakeGemini();
    const embedder = createGeminiEmbedder({ apiKey, baseUrl: gemini.baseUrl });
    const documents = Array.from({ length: 45 }, (_, i) => ({
      title: `Ley ${String(i)}`,
      text: `Texto ${String(i)}`,
    }));

    const vectors = await embedder.embedDocuments(documents);

    expect(gemini.received.map((r) => r.body.requests.length)).toEqual([20, 20, 5]);
    expect(gemini.received[0]?.path).toBe('/v1/models/gemini-embedding-2:batchEmbedContents');
    expect(gemini.received[0]?.apiKey).toBe(apiKey);
    expect(gemini.received[0]?.body.requests[1]).toMatchObject({
      model: 'models/gemini-embedding-2',
      content: { parts: [{ text: 'title: Ley 1 | text: Texto 1' }] },
      outputDimensionality: 768,
    });
    expect(vectors).toHaveLength(45);
    for (const vector of vectors) {
      expect(vector).toHaveLength(768);
      expect(norm(vector)).toBeCloseTo(1, 10);
    }
  });

  it('embeds a query with the search task prefix', async () => {
    const gemini = await fakeGemini();
    const embedder = createGeminiEmbedder({ apiKey, baseUrl: gemini.baseUrl });

    const vector = await embedder.embedQuery('¿quién evalúa el control interno?');

    expect(gemini.received[0]?.body.requests.map((r) => r.content.parts[0]?.text)).toEqual([
      'task: search result | query: ¿quién evalúa el control interno?',
    ]);
    expect(norm(vector)).toBeCloseTo(1, 10);
  });

  it('waits and retries when the quota answers 429, up to its limit', async () => {
    let calls = 0;
    const gemini = await fakeGemini((received) =>
      ++calls <= 2 ? { status: 429, body: { error: { code: 429 } } } : embeddingsFor(received),
    );
    const embedder = createGeminiEmbedder({ apiKey, baseUrl: gemini.baseUrl, retryDelayMs: 1 });

    expect(await embedder.embedQuery('consulta')).toHaveLength(768);
    expect(calls).toBe(3);

    const limited = createGeminiEmbedder({
      apiKey,
      baseUrl: gemini.baseUrl,
      retryDelayMs: 1,
      maxRetries: 1,
    });
    calls = 0;
    await expect(limited.embedQuery('consulta')).rejects.toThrow('Gemini answered 429');
  });

  // The details as Gemini answered them on 2026-12-24.
  const quotaExceeded = (quotaId: string) => ({
    status: 429,
    body: {
      error: {
        code: 429,
        status: 'RESOURCE_EXHAUSTED',
        details: [
          { '@type': 'type.googleapis.com/google.rpc.Help', links: [] },
          { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId }] },
          { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '41115s' },
        ],
      },
    },
  });

  it('gives up at once when the quota of the day is spent', async () => {
    const gemini = await fakeGemini(() =>
      quotaExceeded('EmbedContentRequestsPerDayPerUserPerProjectPerModel-FreeTier'),
    );
    const embedder = createGeminiEmbedder({ apiKey, baseUrl: gemini.baseUrl });

    await expect(embedder.embedQuery('consulta')).rejects.toThrow(GeminiDailyQuotaError);
    expect(gemini.received).toHaveLength(1);
  });

  it('still waits for the quota of the minute', async () => {
    const gemini = await fakeGemini((received) =>
      gemini.received.length === 1
        ? quotaExceeded('EmbedContentRequestsPerMinutePerUserPerProjectPerModel-FreeTier')
        : embeddingsFor(received),
    );
    const embedder = createGeminiEmbedder({ apiKey, baseUrl: gemini.baseUrl, retryDelayMs: 1 });

    expect(await embedder.embedQuery('consulta')).toHaveLength(768);
  });

  it('fails within the timeout when the server accepts and never answers', async () => {
    const gemini = await fakeGemini(() => 'hang');
    const embedder = createGeminiEmbedder({ apiKey, baseUrl: gemini.baseUrl, timeoutMs: 300 });
    const started = performance.now();

    await expect(embedder.embedQuery('consulta')).rejects.toThrow(
      'Gemini did not answer within 300 ms',
    );
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it('sends no more batches once the signal of the caller is aborted', async () => {
    const limit = new AbortController();
    const gemini = await fakeGemini((received) => {
      if (gemini.received.length === 2) limit.abort();
      return embeddingsFor(received);
    });
    const embedder = createGeminiEmbedder({ apiKey, baseUrl: gemini.baseUrl });
    const documents = Array.from({ length: 100 }, () => ({ title: 'Ley', text: 'Texto' }));

    await expect(embedder.embedDocuments(documents, limit.signal)).rejects.toThrow(
      'The embedding was cancelled',
    );

    expect(gemini.received).toHaveLength(2);
  });

  it('leaves the pause between retries when the signal is aborted, without another request', async () => {
    const gemini = await fakeGemini(() => ({ status: 429, body: { error: { code: 429 } } }));
    const embedder = createGeminiEmbedder({
      apiKey,
      baseUrl: gemini.baseUrl,
      retryDelayMs: 30_000,
    });
    const started = performance.now();

    await expect(
      embedder.embedDocuments([{ title: 'Ley', text: 'Texto' }], AbortSignal.timeout(300)),
    ).rejects.toThrow('The embedding was cancelled');

    expect(performance.now() - started).toBeLessThan(2_000);
    expect(gemini.received).toHaveLength(1);
  });

  it('cuts a request in progress when the signal is aborted', async () => {
    const gemini = await fakeGemini(() => 'hang');
    const embedder = createGeminiEmbedder({ apiKey, baseUrl: gemini.baseUrl });
    const started = performance.now();

    await expect(
      embedder.embedDocuments([{ title: 'Ley', text: 'Texto' }], AbortSignal.timeout(300)),
    ).rejects.toThrow('The embedding was cancelled');

    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it('never puts the key nor the text in its error', async () => {
    const gemini = await fakeGemini(() => ({ status: 400 }));
    const embedder = createGeminiEmbedder({ apiKey, baseUrl: gemini.baseUrl });

    const error = await embedder.embedQuery('texto confidencial').then(
      () => new Error('expected a failure'),
      (e: unknown) => e as Error,
    );

    expect(error.message).toBe('Gemini answered 400');
    expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toMatch(
      /test-key|confidencial/,
    );
  });

  it('rejects a count of vectors different from the texts sent', async () => {
    const gemini = await fakeGemini(() => ({ status: 200, body: { embeddings: [] } }));
    const embedder = createGeminiEmbedder({ apiKey, baseUrl: gemini.baseUrl });

    await expect(embedder.embedQuery('consulta')).rejects.toThrow(
      'Gemini returned 0 vectors for 1 texts',
    );
  });
});
