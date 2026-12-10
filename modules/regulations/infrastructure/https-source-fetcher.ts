import { err, ok } from '@app/kernel/result';
import type { FetchFailure, SourceFetcher } from '../application/index.ts';

export interface HttpsSourceFetcherOptions {
  allowedHosts: readonly string[];
  timeoutMs?: number;
  maxBytes?: number;
  // Plain HTTP for a local test server only; production config never sets it.
  insecureHostsForTesting?: readonly string[];
}

const maxRedirects = 3;

class FetchStop extends Error {
  readonly failure: FetchFailure;
  constructor(failure: FetchFailure) {
    super(failure);
    this.failure = failure;
  }
}

// Outbound call to a public site: host allow-list, same-host redirects only, a size cap read in
// parts and one timeout for the whole download (D0-6, CA13).
export function createHttpsSourceFetcher(options: HttpsSourceFetcherOptions): SourceFetcher {
  const timeoutMs = options.timeoutMs ?? 30_000;
  const maxBytes = options.maxBytes ?? 10 * 1024 * 1024;
  const insecure = new Set(options.insecureHostsForTesting ?? []);
  const allowed = new Set(options.allowedHosts);

  const check = (raw: string): URL => {
    const url = URL.canParse(raw) ? new URL(raw) : null;
    if (
      !url ||
      !(url.protocol === 'https:' || (url.protocol === 'http:' && insecure.has(url.hostname)))
    ) {
      throw new FetchStop('not_https');
    }
    if (!allowed.has(url.hostname)) throw new FetchStop('host_not_allowed');
    return url;
  };

  async function readCapped(body: ReadableStream<Uint8Array> | null): Promise<Uint8Array> {
    const parts: Uint8Array[] = [];
    let size = 0;
    if (body) {
      for await (const part of body) {
        size += part.byteLength;
        if (size > maxBytes) throw new FetchStop('too_large');
        parts.push(part);
      }
    }
    return new Uint8Array(Buffer.concat(parts));
  }

  async function download(start: URL, signal: AbortSignal) {
    let url = start;
    for (let hop = 0; ; hop++) {
      const response = await fetch(url, { redirect: 'manual', signal });
      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location) {
        await response.body?.cancel();
        const next = new URL(location, url);
        if (hop >= maxRedirects || next.host !== url.host || next.protocol !== url.protocol) {
          throw new FetchStop('redirect_not_allowed');
        }
        url = next;
        continue;
      }
      if (!response.ok) throw new FetchStop('http_status');
      const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
      if (!contentType.startsWith('text/html')) throw new FetchStop('not_html');
      return { bytes: await readCapped(response.body), contentType };
    }
  }

  return {
    isAllowed: (raw) => {
      try {
        check(raw);
        return true;
      } catch {
        return false;
      }
    },
    fetch: async (raw) => {
      const signal = AbortSignal.timeout(timeoutMs);
      try {
        return ok(await download(check(raw), signal));
      } catch (error) {
        if (error instanceof FetchStop) return err(error.failure);
        return err(signal.aborted ? 'timeout' : 'network');
      }
    },
  };
}
