import { err, ok, type Result } from '@app/kernel/result';
import type { UserRepository } from './ports.ts';

export async function disableUser(
  deps: { users: UserRepository },
  input: { entityId: string; userId: string },
): Promise<Result<void, 'unknown_user'>> {
  const user = await deps.users.findById(input.entityId, input.userId);
  if (!user) return err('unknown_user');
  await deps.users.updateStatus(user.disable());
  return ok(undefined);
}
