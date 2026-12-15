// Kept in a signed cookie between the redirect to the provider and the callback.
export interface LoginTransaction {
  readonly state: string;
  readonly nonce: string;
  readonly codeVerifier: string;
  readonly returnTo: string;
}

export type RefusedLogin = 'not_registered' | 'email_not_verified';

export interface VerifiedIdentity {
  readonly issuer: string;
  readonly subject: string;
  // Only used to accept an invitation at the first login. Personal data: never logged.
  readonly email?: string | undefined;
  readonly emailVerified: boolean;
  // Signs this login out of the provider, server to server: no token leaves the adapter.
  readonly endProviderSession: () => Promise<void>;
}

// OIDC authorization code flow with PKCE, run by the API as a confidential client (BFF).
// Every method rejects when the provider is unreachable or the response does not verify.
export interface IdentityProvider {
  beginLogin(input: { returnTo: string }): Promise<{ url: URL; transaction: LoginTransaction }>;
  completeLogin(callbackUrl: URL, transaction: LoginTransaction): Promise<VerifiedIdentity>;
  // With refusedLogin the provider sends the browser back to the sign-in screen with that error.
  logoutUrl(refusedLogin?: RefusedLogin): Promise<URL>;
}
