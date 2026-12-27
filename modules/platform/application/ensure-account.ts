import { err, type Result } from '@app/kernel/result';
import type { AccountFailure } from '../domain/email-delivery.ts';
import { ExternalIdentity } from '../domain/external-identity.ts';
import type { IdentityAccount, IdentityAccounts, UserRepository } from './ports.ts';

export interface AccountDeps {
  users: UserRepository;
  accounts: IdentityAccounts;
}

interface Invitee {
  entityId: string;
  userId: string;
  email: string;
}

async function link(
  deps: AccountDeps,
  { entityId, userId }: Invitee,
  subject: string,
): Promise<Result<void, AccountFailure>> {
  const identity = ExternalIdentity.create({ issuer: deps.accounts.issuer, subject });
  if (!identity.ok) return err('identity_unavailable');
  const linked = await deps.users.replaceIdentity(entityId, userId, identity.value);
  return linked.ok ? linked : err('account_conflict');
}

// Links an account found by its email before anything else touches it: the unique identity refuses
// the one that already belongs to another person, who may have changed their email at the provider.
async function findOwn(
  deps: AccountDeps,
  invitee: Invitee,
): Promise<Result<IdentityAccount | null, AccountFailure>> {
  const { accounts, users } = deps;
  const known = await users.identityOf(invitee.entityId, invitee.userId, accounts.issuer);
  if (known) {
    const current = await accounts.find({ subject: known.subject });
    if (!current.ok || current.value) return current;
  }
  const found = await accounts.find({ email: invitee.email });
  if (!found.ok || !found.value) return found;
  const linked = await link(deps, invitee, found.value.subject);
  return linked.ok ? found : linked;
}

// Leaves one enabled account, linked to the invitee, with a link to set its password on its way.
// An unverified one is replaced: whoever opened it may know its password.
export async function ensureAccount(
  deps: AccountDeps,
  invitee: Invitee,
): Promise<Result<'sent' | 'already_activated', AccountFailure>> {
  const { accounts } = deps;
  const own = await findOwn(deps, invitee);
  if (!own.ok) return own;
  if (own.value?.emailVerified) {
    const { subject, enabled } = own.value;
    if (!enabled) {
      const reopened = await accounts.setEnabled(subject, true);
      if (!reopened.ok) return reopened;
    }
    return accounts.sendActivation(subject);
  }
  if (own.value) {
    const removed = await accounts.remove(own.value.subject);
    if (!removed.ok) return removed;
  }
  const created = await accounts.create(invitee.email);
  if (!created.ok) return created;
  const linked = await link(deps, invitee, created.value.subject);
  if (!linked.ok) return linked;
  return accounts.sendActivation(created.value.subject);
}
