import { createHash, randomBytes } from 'node:crypto';
import type { IdentityProvider, VerifiedIdentity } from '../identity-provider.ts';

const random = () => randomBytes(16).toString('base64url');

// Plays the provider in HTTP tests: codes are issued on demand and checked against the state.
export function createFakeIdentityProvider() {
  const codes = new Map<string, VerifiedIdentity>();
  const control = { unavailable: false, endSessionFails: false };
  const endedSessions: string[] = [];

  const provider: IdentityProvider = {
    beginLogin: ({ returnTo }) => {
      if (control.unavailable) return Promise.reject(new Error('provider unreachable'));
      const transaction = { state: random(), nonce: random(), codeVerifier: random(), returnTo };
      const url = new URL('https://idp.test/authorize');
      url.search = new URLSearchParams({
        response_type: 'code',
        client_id: 'control-interno-api',
        scope: 'openid',
        code_challenge: createHash('sha256').update(transaction.codeVerifier).digest('base64url'),
        code_challenge_method: 'S256',
        state: transaction.state,
        nonce: transaction.nonce,
      }).toString();
      return Promise.resolve({ url, transaction });
    },
    completeLogin: (callbackUrl, transaction) => {
      const identity = codes.get(callbackUrl.searchParams.get('code') ?? '');
      const stateMatches = callbackUrl.searchParams.get('state') === transaction.state;
      if (!identity || !stateMatches || callbackUrl.searchParams.has('error')) {
        return Promise.reject(new Error('authorization response rejected'));
      }
      return Promise.resolve(identity);
    },
    logoutUrl: (refusedLogin) => {
      if (control.unavailable) return Promise.reject(new Error('provider unreachable'));
      const url = new URL('https://idp.test/logout?client_id=control-interno-api');
      if (refusedLogin) url.searchParams.set('login_error', refusedLogin);
      return Promise.resolve(url);
    },
  };

  // Without claims the provider vouches for no email, like an account that never had one.
  const issueCode = (
    identity: Omit<VerifiedIdentity, 'emailVerified' | 'endProviderSession'> & {
      emailVerified?: boolean;
    },
  ): string => {
    const code = random();
    const endProviderSession = () => {
      if (control.endSessionFails) return Promise.reject(new Error('provider unreachable'));
      endedSessions.push(identity.subject);
      return Promise.resolve();
    };
    codes.set(code, { emailVerified: false, ...identity, endProviderSession });
    return code;
  };

  return { provider, control, endedSessions, issueCode };
}
