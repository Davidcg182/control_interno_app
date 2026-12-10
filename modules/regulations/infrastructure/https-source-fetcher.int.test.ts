import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createHttpsSourceFetcher } from './https-source-fetcher.ts';

const servers: Server[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

async function serve(handler: RequestListener) {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `127.0.0.1:${String((server.address() as AddressInfo).port)}`;
}

const html =
  (body: string): RequestListener =>
  (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(body);
  };

// The local server speaks plain HTTP: only this test lets 127.0.0.1 skip the https rule.
const fetcherFor = (options: { timeoutMs?: number; maxBytes?: number } = {}) =>
  createHttpsSourceFetcher({
    allowedHosts: ['cancilleria.gov.co', '127.0.0.1'],
    insecureHostsForTesting: ['127.0.0.1'],
    ...options,
  });

describe('HTTPS source fetcher', () => {
  it('returns the bytes and content type of an HTML page', async () => {
    const host = await serve((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end(Buffer.from('<p>Art\xedculo</p>', 'latin1'));
    });

    const result = await fetcherFor().fetch(`http://${host}/ley.htm`);

    expect(result).toEqual({
      ok: true,
      value: {
        bytes: new Uint8Array(Buffer.from('<p>Art\xedculo</p>', 'latin1')),
        contentType: 'text/html',
      },
    });
  });

  it('allows only https and the listed hosts', async () => {
    const fetcher = createHttpsSourceFetcher({ allowedHosts: ['cancilleria.gov.co'] });

    expect(fetcher.isAllowed('https://cancilleria.gov.co/ley.htm')).toBe(true);
    expect(fetcher.isAllowed('https://www.cancilleria.gov.co.evil.example/ley.htm')).toBe(false);
    expect(await fetcher.fetch('http://cancilleria.gov.co/ley.htm')).toEqual({
      ok: false,
      error: 'not_https',
    });
    expect(await fetcher.fetch('https://evil.example/ley.htm')).toEqual({
      ok: false,
      error: 'host_not_allowed',
    });
    expect(await fetcher.fetch('no es una url')).toEqual({ ok: false, error: 'not_https' });
  });

  it('follows a redirect within the same host and rejects one to another host', async () => {
    const host = await serve((request, response) => {
      if (request.url === '/old.htm') {
        response.writeHead(301, { location: '/new.htm' }).end();
      } else if (request.url === '/away.htm') {
        response.writeHead(302, { location: 'https://evil.example/ley.htm' }).end();
      } else {
        html('<p>nuevo</p>')(request, response);
      }
    });

    const followed = await fetcherFor().fetch(`http://${host}/old.htm`);
    expect(followed.ok && Buffer.from(followed.value.bytes).toString()).toBe('<p>nuevo</p>');
    expect(await fetcherFor().fetch(`http://${host}/away.htm`)).toEqual({
      ok: false,
      error: 'redirect_not_allowed',
    });
  });

  it('stops after three redirects', async () => {
    const host = await serve((request, response) => {
      const step = Number(request.url?.slice(1) ?? 0);
      response.writeHead(302, { location: `/${String(step + 1)}` }).end();
    });

    expect(await fetcherFor().fetch(`http://${host}/0`)).toEqual({
      ok: false,
      error: 'redirect_not_allowed',
    });
  });

  it('rejects an error status, a page that is not HTML and one over the size limit', async () => {
    const host = await serve((request, response) => {
      if (request.url === '/missing.htm') response.writeHead(404).end();
      else if (request.url === '/file.pdf') {
        response.writeHead(200, { 'content-type': 'application/pdf' });
        response.end('%PDF');
      } else {
        response.writeHead(200, { 'content-type': 'text/html' });
        response.write('x'.repeat(600));
        response.end('x'.repeat(600));
      }
    });
    const fetcher = fetcherFor({ maxBytes: 1_000 });

    expect(await fetcher.fetch(`http://${host}/missing.htm`)).toEqual({
      ok: false,
      error: 'http_status',
    });
    expect(await fetcher.fetch(`http://${host}/file.pdf`)).toEqual({
      ok: false,
      error: 'not_html',
    });
    expect(await fetcher.fetch(`http://${host}/big.htm`)).toEqual({
      ok: false,
      error: 'too_large',
    });
  });

  it('gives up within the timeout when the server accepts and never answers', async () => {
    const host = await serve(() => undefined);
    const started = performance.now();

    expect(await fetcherFor({ timeoutMs: 200 }).fetch(`http://${host}/ley.htm`)).toEqual({
      ok: false,
      error: 'timeout',
    });
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it('reports a network failure when nothing listens', async () => {
    const host = await serve(() => undefined);
    const [server] = servers.splice(0);
    await new Promise((resolve) => server?.close(resolve));

    expect(await fetcherFor().fetch(`http://${host}/ley.htm`)).toEqual({
      ok: false,
      error: 'network',
    });
  });
});
