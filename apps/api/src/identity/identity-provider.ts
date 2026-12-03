// Kept in a signed cookie between the redirect to the provider and the callback.
export interface LoginTransaction {
  readonly state: string;
  readonly nonce: string;
  readonly codeVerifier: string;
  readonly returnTo: string;
}

export interface VerifiedIdentity {
  readonly issuer: string;
  readonly subject: string;
}

// OIDC authorization code flow with PKCE, run by the API as a confidential client (BFF).
// Every method rejects when the provider is unreachable or the response does not verify.
export interface IdentityProvider {
  beginLogin(input: { returnTo: string }): Promise<{ url: URL; transaction: LoginTransaction }>;
  completeLogin(callbackUrl: URL, transaction: LoginTransaction): Promise<VerifiedIdentity>;
  logoutUrl(): Promise<URL>;
}
