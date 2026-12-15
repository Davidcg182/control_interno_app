import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LoginTransaction } from './identity-provider.ts';
import { createOpenIdIdentityProvider } from './openid-identity-provider.ts';

const clientId = 'control-interno-api';
const publicOrigin = 'http://localhost:5173';
const base64url = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

// A provider on loopback that answers discovery and the token endpoint. The client does not check
// the ID token signature (it comes straight from the token endpoint over TLS), only its claims.
let server: Server;
let issuer: string;
let idTokenClaims: Record<string, unknown> = {};

beforeAll(async () => {
  server = createServer((request, response) => {
    response.setHeader('content-type', 'application/json');
    if (request.url === '/.well-known/openid-configuration') {
      response.end(
        JSON.stringify({
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          end_session_endpoint: `${issuer}/logout`,
          jwks_uri: `${issuer}/jwks`,
          response_types_supported: ['code'],
        }),
      );
      return;
    }
    const now = Math.floor(Date.now() / 1000);
    const claims = { iss: issuer, aud: clientId, sub: 'subject-1', iat: now, exp: now + 300 };
    const idToken = `${base64url({ alg: 'RS256' })}.${base64url({ ...claims, ...idTokenClaims })}.c2ln`;
    response.end(JSON.stringify({ access_token: 'at', token_type: 'Bearer', id_token: idToken }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  issuer = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});

afterAll(() => {
  server.close();
});

const provider = () =>
  createOpenIdIdentityProvider({
    issuerUrl: new URL(issuer),
    clientId,
    clientSecret: 'client-secret',
    publicOrigin,
  });

async function signInAuthenticatedSecondsAgo(seconds: number) {
  const idp = provider();
  const { transaction } = await idp.beginLogin({ returnTo: '/home' });
  idTokenClaims = {
    nonce: transaction.nonce,
    auth_time: Math.floor(Date.now() / 1000) - seconds,
    email: 'persona@control-interno.test',
    email_verified: true,
  };
  const callback = new URL(`${publicOrigin}/api/auth/callback`);
  callback.searchParams.set('code', 'code-1');
  callback.searchParams.set('state', transaction.state);
  return idp.completeLogin(callback, transaction satisfies LoginTransaction);
}

describe('OpenID identity provider', () => {
  it('asks the provider for a fresh sign-in, even with a live provider session', async () => {
    const { url } = await provider().beginLogin({ returnTo: '/home' });

    expect(url.searchParams.get('prompt')).toBe('login');
    expect(url.searchParams.get('max_age')).toBe('300');
  });

  it('accepts a sign-in the person just made', async () => {
    const identity = await signInAuthenticatedSecondsAgo(10);

    expect(identity).toMatchObject({ subject: 'subject-1', emailVerified: true });
  });

  it('refuses a sign-in the provider reused from an earlier session', async () => {
    await expect(signInAuthenticatedSecondsAgo(60 * 60)).rejects.toThrow();
  });

  it('refuses an ID token that does not say when the person signed in', async () => {
    const idp = provider();
    const { transaction } = await idp.beginLogin({ returnTo: '/home' });
    idTokenClaims = { nonce: transaction.nonce, email: 'persona@control-interno.test' };
    const callback = new URL(`${publicOrigin}/api/auth/callback`);
    callback.searchParams.set('code', 'code-1');
    callback.searchParams.set('state', transaction.state);

    await expect(idp.completeLogin(callback, transaction)).rejects.toThrow();
  });
});
