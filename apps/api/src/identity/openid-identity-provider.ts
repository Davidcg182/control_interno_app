import {
  allowInsecureRequests,
  authorizationCodeGrant,
  buildAuthorizationUrl,
  buildEndSessionUrl,
  calculatePKCECodeChallenge,
  ClientSecretBasic,
  type Configuration,
  discovery,
  fetchUserInfo,
  randomNonce,
  randomPKCECodeVerifier,
  randomState,
} from 'openid-client';
import type { IdentityProvider } from './identity-provider.ts';

const timeoutSeconds = 5;
// Every sign-in asks for the password again, even while the provider still has a session (a shared
// computer, or a provider logout page closed without choosing). The API also checks auth_time, so a
// provider that ignored prompt=login would be refused (fail closed).
const freshSignInSeconds = 300;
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

  // Not in the OIDC standard: Keycloak ends the whole session on a POST with its refresh token.
  // The redirect based logout would need the ID token in a browser URL (D0-6).
  const endSessionOf = async (config: Configuration, refreshToken: string | undefined) => {
    const endpoint = config.serverMetadata().end_session_endpoint;
    if (!endpoint || !refreshToken) throw new Error('The provider session cannot be ended');
    const response = await fetch(endpoint, {
      method: 'POST',
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
      }),
      signal: AbortSignal.timeout(timeoutSeconds * 1000),
    });
    if (!response.ok) throw new Error(`Provider logout answered ${String(response.status)}`);
  };

  return {
    beginLogin: async ({ returnTo }) => {
      const config = await configuration();
      const codeVerifier = randomPKCECodeVerifier();
      const state = randomState();
      const nonce = randomNonce();
      const url = buildAuthorizationUrl(config, {
        redirect_uri: redirectUri,
        scope: 'openid email',
        code_challenge: await calculatePKCECodeChallenge(codeVerifier),
        code_challenge_method: 'S256',
        state,
        nonce,
        prompt: 'login',
        max_age: String(freshSignInSeconds),
      });
      return { url, transaction: { state, nonce, codeVerifier, returnTo } };
    },
    completeLogin: async (callbackUrl, transaction) => {
      const config = await configuration();
      const tokens = await authorizationCodeGrant(config, callbackUrl, {
        pkceCodeVerifier: transaction.codeVerifier,
        expectedState: transaction.state,
        expectedNonce: transaction.nonce,
        maxAge: freshSignInSeconds,
      });
      const claims = tokens.claims();
      if (!claims) throw new Error('The provider returned no ID token');
      // A provider may keep the email out of the ID token and only answer it at userinfo.
      const source =
        claims.email === undefined
          ? await fetchUserInfo(config, tokens.access_token, claims.sub)
          : claims;
      return {
        issuer: claims.iss,
        subject: claims.sub,
        email: typeof source.email === 'string' ? source.email : undefined,
        emailVerified: source.email_verified === true,
        endProviderSession: () => endSessionOf(config, tokens.refresh_token),
      };
    },
    logoutUrl: async (refusedLogin) =>
      buildEndSessionUrl(await configuration(), {
        client_id: clientId,
        post_logout_redirect_uri: refusedLogin
          ? `${publicOrigin}/?login_error=${refusedLogin}`
          : `${publicOrigin}/`,
      }),
  };
}
