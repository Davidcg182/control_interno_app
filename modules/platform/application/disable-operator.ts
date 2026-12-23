import { err, type Result } from '@app/kernel/result';
import { EmailAddress } from '../domain/email-address.ts';
import { operatorEntityId } from '../domain/operator.ts';
import { disableUser } from './disable-user.ts';
import type { TeamRepository, UserRepository } from './ports.ts';

// Command only. An open session dies on its next request: resuming it resolves the actor again.
export async function disableOperator(
  deps: { team: TeamRepository; users: UserRepository },
  input: { email: string },
): Promise<Result<void, 'invalid_email' | 'unknown_operator' | 'unknown_user'>> {
  const email = EmailAddress.parse(input.email);
  if (!email.ok) return email;
  const entityId = operatorEntityId;
  const operator = (await deps.team.list(entityId)).find((m) => m.email === email.value.value);
  if (!operator) return err('unknown_operator');
  return disableUser(deps, { entityId, userId: operator.userId });
}
