import {
  allowInsecureRequests,
  authorizationCodeGrant,
  buildAuthorizationUrl,
  buildEndSessionUrl,
  calculatePKCECodeChallenge,
  ClientSecretBasic,
  type Configuration,
  discovery,
  randomNonce,
  randomPKCECodeVerifier,
  randomState,
} from 'openid-client';
import type { IdentityProvider } from './identity-provider.ts';

const timeoutSeconds = 5;
const loopbackHosts = new Set(['localhost', '127.0.0.1']);

export interface OpenIdOptions {
  issuerUrl: URL;
  clientId: string;
  clientSecret: string;
  publicOrigin: string;
}

// Discovery is lazy and retried on the next request after a failure: a provider outage blocks
// sign-in only, never the API's startup (Cloud Run would keep restarting it).
export function createOpenIdIdentityProvider(options: OpenIdOptions): IdentityProvider {
  const { issuerUrl, clientId, clientSecret, publicOrigin } = options;
  const redirectUri = `${publicOrigin}/api/auth/callback`;
  const insecure = issuerUrl.protocol === 'http:' && loopbackHosts.has(issuerUrl.hostname);
  let pending: Promise<Configuration> | null = null;

  const configuration = (): Promise<Configuration> => {
    pending ??= discovery(issuerUrl, clientId, undefined, ClientSecretBasic(clientSecret), {
      timeout: timeoutSeconds,
      // eslint-disable-next-line @typescript-eslint/no-deprecated -- only for the loopback dev provider
      ...(insecure ? { execute: [allowInsecureRequests] } : {}),
    }).catch((error: unknown) => {
      pending = null;
      throw error;
    });
    return pending;
  };

  return {
    beginLogin: async ({ returnTo }) => {
      const config = await configuration();
      const codeVerifier = randomPKCECodeVerifier();
      const state = randomState();
      const nonce = randomNonce();
      const url = buildAuthorizationUrl(config, {
        redirect_uri: redirectUri,
        scope: 'openid',
        code_challenge: await calculatePKCECodeChallenge(codeVerifier),
        code_challenge_method: 'S256',
        state,
        nonce,
      });
      return { url, transaction: { state, nonce, codeVerifier, returnTo } };
    },
    completeLogin: async (callbackUrl, transaction) => {
      const tokens = await authorizationCodeGrant(await configuration(), callbackUrl, {
        pkceCodeVerifier: transaction.codeVerifier,
        expectedState: transaction.state,
        expectedNonce: transaction.nonce,
        idTokenExpected: true,
      });
      const claims = tokens.claims();
      if (!claims) throw new Error('The provider returned no ID token');
      return { issuer: claims.iss, subject: claims.sub };
    },
    logoutUrl: async () =>
      buildEndSessionUrl(await configuration(), {
        client_id: clientId,
        post_logout_redirect_uri: `${publicOrigin}/`,
      }),
  };
}
