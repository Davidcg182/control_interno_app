import { newId } from '@app/kernel/id';
import { operatorEntityId } from '../../domain/operator.ts';
import type { Actor } from '../actor.ts';
import { ensureOperatorEntity } from '../ensure-operator-entity.ts';
import type { IdentityDirectory, RoleRepository, UserRepository } from '../ports.ts';
import { registerUser } from '../register-user.ts';
import { resolveActor } from '../resolve-actor.ts';
import { testIssuer } from './sessions.ts';

type Deps = Parameters<typeof ensureOperatorEntity>[0] & {
  users: UserRepository;
  roles: RoleRepository;
  identities: IdentityDirectory;
};

// Works over the in-memory fakes and over the Postgres adapters.
export async function plantOperator(deps: Deps, subject = newId()): Promise<Actor> {
  await ensureOperatorEntity(deps);
  const roleId = await deps.roles.findIdByName(operatorEntityId, deps.operatorRole.name);
  if (!roleId) throw new Error('The operator entity has no operator role');
  const registered = await registerUser(deps, {
    entityId: operatorEntityId,
    displayName: subject,
    email: `${subject}@plataforma.test`,
    issuer: testIssuer,
    subject,
    roleId,
  });
  if (!registered.ok) throw new Error(registered.error);
  const actor = await resolveActor(deps, { issuer: testIssuer, subject });
  if (!actor.ok) throw new Error(actor.error);
  return actor.value;
}
