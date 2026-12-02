import { err, type Result } from '@app/kernel/result';
import { ExternalIdentity } from '../domain/external-identity.ts';
import type { UserRepository } from './ports.ts';

export async function linkExternalIdentity(
  deps: { users: UserRepository },
  input: { entityId: string; userId: string; issuer: string; subject: string },
): Promise<Result<void, 'unknown_user' | 'malformed_identity' | 'identity_already_linked'>> {
  const identity = ExternalIdentity.create(input);
  if (!identity.ok) return identity;
  const user = await deps.users.findById(input.entityId, input.userId);
  if (!user) return err('unknown_user');
  return deps.users.linkIdentity(user.entityId, user.id, identity.value);
}
