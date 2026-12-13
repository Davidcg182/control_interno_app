import type { EntityTransaction } from '@app/database/client';
import type { User } from '../domain/user.ts';
import { userRoles, users } from './platform.schema.ts';

export async function insertUser(
  tx: EntityTransaction,
  user: User,
  roleId: string | null,
): Promise<void> {
  const { id, entityId, displayName, email, status, invitationExpiresAt } = user;
  await tx.insert(users).values({ id, entityId, displayName, email, status, invitationExpiresAt });
  if (roleId !== null) await tx.insert(userRoles).values({ entityId, userId: id, roleId });
}
