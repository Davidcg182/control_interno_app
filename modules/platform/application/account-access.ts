import type { ExternalIdentity } from '../domain/external-identity.ts';
import type { IdentityAccounts } from './ports.ts';

// Whether the account at the provider followed what the platform already decided. The platform
// always goes first: a provider that does not answer cannot keep somebody's access alive.
export type AccountSync = 'synced' | 'failed';

interface Deps {
  accounts: IdentityAccounts;
}

const syncOf = (result: { ok: boolean }): AccountSync => (result.ok ? 'synced' : 'failed');

// A disabled account still holds its email, so a revoked invitation removes the one never used.
export async function closeAccount(
  { accounts }: Deps,
  identity: ExternalIdentity | null,
  reason: 'revoked' | 'disabled',
): Promise<AccountSync> {
  if (!identity) return 'synced';
  const { subject } = identity;
  const found = await accounts.find({ subject });
  if (!found.ok || !found.value) return syncOf(found);
  if (reason === 'revoked' && !found.value.emailVerified) {
    return syncOf(await accounts.remove(subject));
  }
  return syncOf(await accounts.setEnabled(subject, false));
}

export async function reopenAccount(
  { accounts }: Deps,
  identity: ExternalIdentity | null,
): Promise<AccountSync> {
  if (!identity) return 'synced';
  const found = await accounts.find({ subject: identity.subject });
  if (!found.ok || !found.value) return syncOf(found);
  return syncOf(await accounts.setEnabled(identity.subject, true));
}
