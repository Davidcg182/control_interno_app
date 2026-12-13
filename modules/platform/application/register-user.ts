import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { ExternalIdentity } from '../domain/external-identity.ts';
import { User } from '../domain/user.ts';
import type { RoleRepository, UserRepository } from './ports.ts';

export type RegisterUserError =
  | 'empty_display_name'
  | 'invalid_email'
  | 'malformed_identity'
  | 'unknown_role'
  | 'identity_already_linked'
  | 'email_already_registered';

export async function registerUser(
  deps: { users: UserRepository; roles: RoleRepository },
  input: {
    entityId: string;
    displayName: string;
    email?: string;
    issuer: string;
    subject: string;
    roleId?: string;
  },
): Promise<Result<{ userId: string }, RegisterUserError>> {
  const user = User.create({ ...input, id: newId() });
  if (!user.ok) return user;
  const identity = ExternalIdentity.create(input);
  if (!identity.ok) return identity;
  const roleId = input.roleId ?? null;
  // A role of another entity is indistinguishable from a missing one, as the RLS intends.
  if (roleId !== null) {
    const existing = await deps.roles.findExistingIds(input.entityId, [roleId]);
    if (existing.length === 0) return err('unknown_role');
  }
  const saved = await deps.users.register(user.value, identity.value, roleId);
  if (!saved.ok) return saved;
  return ok({ userId: user.value.id });
}
