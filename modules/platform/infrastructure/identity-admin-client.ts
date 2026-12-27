import { z } from 'zod';

export interface IdentityAdminClientOptions {
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  scope?: string;
  // Of each call, the token included.
  timeoutMs: number;
}

export interface IdentityAdminResponse {
  readonly status: number;
  readonly body: unknown;
  readonly location: string | null;
}

export const succeeded = (response: IdentityAdminResponse | null) =>
  response !== null && response.status >= 200 && response.status < 300;

// All a provider learns about the person besides the email: its messages greet by name, and one
// typed by the inviter could turn them into phishing.
export const fixedName = { given: 'Usuario', family: 'invitado' };

const renewalMarginMs = 30_000;
const tokenSchema = z.object({ access_token: z.string().min(1), expires_in: z.number() });

const parsed = (text: string): unknown => (text === '' ? undefined : JSON.parse(text));

// Calls the administration API of a provider as a service account. null: no usable answer, for
// whatever reason; the detail is dropped on purpose, it may carry the email or a credential.
export function createIdentityAdminClient(options: IdentityAdminClientOptions) {
  const { tokenUrl, clientId, clientSecret, scope, timeoutMs } = options;
  const credentials = Buffer.from(
    `${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`,
  ).toString('base64');
  let held: { token: string; renewAt: number } | null = null;

  const send = async (url: string, init: RequestInit): Promise<IdentityAdminResponse | null> => {
    try {
      const response = await fetch(url, {
        ...init,
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
      const location = response.headers.get('location');
      return { status: response.status, body: parsed(await response.text()), location };
    } catch {
      return null;
    }
  };

  const token = async (): Promise<string | null> => {
    if (held && Date.now() < held.renewAt) return held.token;
    const response = await send(tokenUrl, {
      method: 'POST',
      headers: { authorization: `Basic ${credentials}` },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        ...(scope === undefined ? {} : { scope }),
      }),
    });
    const issued = tokenSchema.safeParse(response?.body);
    if (!issued.success) return null;
    const { access_token, expires_in } = issued.data;
    held = { token: access_token, renewAt: Date.now() + expires_in * 1000 - renewalMarginMs };
    return access_token;
  };

  const call = async (method: string, url: string, body: unknown) => {
    const bearer = await token();
    if (bearer === null) return null;
    return send(url, {
      method,
      headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  };

  return {
    request: async (
      method: 'GET' | 'POST' | 'PUT' | 'DELETE',
      url: string,
      body?: unknown,
    ): Promise<IdentityAdminResponse | null> => {
      const first = await call(method, url, body);
      if (first?.status !== 401) return first;
      held = null;
      return call(method, url, body);
    },
  };
}
