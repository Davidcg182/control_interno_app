import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll } from 'vitest';

export interface AdminRequest {
  readonly method: string;
  readonly url: URL;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

export interface AdminReply {
  readonly status: number;
  readonly body?: unknown;
  readonly headers?: Record<string, string>;
}

// How long a test waits: plenty when an answer is expected, so a loaded machine does not fail it,
// and little when the provider is mute.
export const answeredMs = 10_000;
export const muteMs = 200;

// A provider on loopback. 'mute' takes the request and never answers it.
export async function startAdminServer(answer: (request: AdminRequest) => AdminReply | 'mute') {
  const requests: AdminRequest[] = [];
  const server = createServer((incoming, response) => {
    const chunks: Buffer[] = [];
    incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
    incoming.on('end', () => {
      const request = {
        method: incoming.method ?? '',
        url: new URL(incoming.url ?? '', origin),
        headers: incoming.headers,
        body: Buffer.concat(chunks).toString(),
      };
      requests.push(request);
      const reply = answer(request);
      if (reply === 'mute') return;
      response.writeHead(reply.status, { 'content-type': 'application/json', ...reply.headers });
      response.end(reply.body === undefined ? undefined : JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });
  return { origin, requests };
}

export const tokenReply = (token = 'service-token', expiresIn = 300): AdminReply => ({
  status: 200,
  body: { access_token: token, expires_in: expiresIn, token_type: 'Bearer' },
});
