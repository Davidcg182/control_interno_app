import { err, ok, type Result } from '@app/kernel/result';
import { EmailAddress } from '../domain/email-address.ts';
import { operatorEntityId } from '../domain/operator.ts';
import { type AccountSync, closeAccount } from './account-access.ts';
import { disableUser } from './disable-user.ts';
import type { AccountDeps } from './ensure-account.ts';
import type { TeamRepository } from './ports.ts';

// Command only. An open session dies on its next request: resuming it resolves the actor again.
export async function disableOperator(
  deps: AccountDeps & { team: TeamRepository },
  input: { email: string },
): Promise<
  Result<{ account: AccountSync }, 'invalid_email' | 'unknown_operator' | 'unknown_user'>
> {
  const email = EmailAddress.parse(input.email);
  if (!email.ok) return email;
  const entityId = operatorEntityId;
  const operator = (await deps.team.list(entityId)).find((m) => m.email === email.value.value);
  if (!operator) return err('unknown_operator');
  const { userId } = operator;
  const disabled = await disableUser(deps, { entityId, userId });
  if (!disabled.ok) return disabled;
  const identity = await deps.users.identityOf(entityId, userId, deps.accounts.issuer);
  return ok({ account: await closeAccount(deps, identity, 'disabled') });
}
