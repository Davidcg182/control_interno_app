import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { ExternalIdentity } from '../domain/external-identity.ts';
import { User } from '../domain/user.ts';
import type { RoleRepository, UserRepository } from './ports.ts';

export type RegisterUserError =
  'empty_display_name' | 'malformed_identity' | 'unknown_role' | 'identity_already_linked';

export async function registerUser(
  deps: { users: UserRepository; roles: RoleRepository },
  input: {
    entityId: string;
    displayName: string;
    email?: string;
    issuer: string;
    subject: string;
    roleIds: readonly string[];
  },
): Promise<Result<{ userId: string }, RegisterUserError>> {
  const user = User.create({ ...input, id: newId() });
  if (!user.ok) return user;
  const identity = ExternalIdentity.create(input);
  if (!identity.ok) return identity;
  const roleIds = [...new Set(input.roleIds)];
  // A role of another entity is indistinguishable from a missing one, as the RLS intends.
  const existing = await deps.roles.findExistingIds(input.entityId, roleIds);
  if (existing.length !== roleIds.length) return err('unknown_role');
  const saved = await deps.users.register(user.value, identity.value, roleIds);
  if (!saved.ok) return saved;
  return ok({ userId: user.value.id });
}
