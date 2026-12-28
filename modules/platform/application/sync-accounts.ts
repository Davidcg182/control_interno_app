import type { EntityStatus } from '../domain/entity-status.ts';
import type { ExternalIdentity } from '../domain/external-identity.ts';
import { type AccountSync, closeAccount, reopenAccount } from './account-access.ts';
import type { IdentityAccounts, TeamRepository, UserRepository } from './ports.ts';

const groupSize = 5;

// Whoever the head of control had disabled stays as they were, in both directions. With the
// provider down it stops after one group: the request does not wait for each person's timeout.
export async function syncAccounts(
  deps: { team: TeamRepository; users: UserRepository; accounts: IdentityAccounts },
  entityId: string,
  status: EntityStatus,
): Promise<AccountSync> {
  const people = (await deps.team.list(entityId)).filter((m) => m.status !== 'disabled');
  // One after another: a large entity must not take every connection of the pool.
  const identities: (ExternalIdentity | null)[] = [];
  for (const { userId } of people) {
    identities.push(await deps.users.identityOf(entityId, userId, deps.accounts.issuer));
  }
  let outcome: AccountSync = 'synced';
  for (let start = 0; start < identities.length; start += groupSize) {
    const synced = await Promise.all(
      identities
        .slice(start, start + groupSize)
        .map((identity) =>
          status === 'active'
            ? reopenAccount(deps, identity)
            : closeAccount(deps, identity, 'disabled'),
        ),
    );
    if (synced.includes('failed')) outcome = 'failed';
    if (!synced.includes('synced')) break;
  }
  return outcome;
}
