import type { Result } from '@app/kernel/result';
import type { Entity } from '../domain/entity.ts';
import type { ExternalIdentity } from '../domain/external-identity.ts';
import type { Role } from '../domain/role.ts';
import type { User } from '../domain/user.ts';

// Every method that reads or writes entity data takes the entity: adapters filter by it and
// run under its RLS context (double barrier). Only IdentityDirectory works without one.
export interface EntityRepository {
  provision(entity: Entity, defaultRoles: readonly Role[]): Promise<void>;
  exists(entityId: string): Promise<boolean>;
}

export interface RoleRepository {
  save(role: Role): Promise<Result<void, 'duplicate_role_name'>>;
  findExistingIds(entityId: string, roleIds: readonly string[]): Promise<string[]>;
  capabilitiesOfUser(entityId: string, userId: string): Promise<string[]>;
}

export interface UserRepository {
  register(
    user: User,
    identity: ExternalIdentity,
    roleIds: readonly string[],
  ): Promise<Result<void, 'identity_already_linked'>>;
  linkIdentity(
    entityId: string,
    userId: string,
    identity: ExternalIdentity,
  ): Promise<Result<void, 'identity_already_linked'>>;
  findById(entityId: string, userId: string): Promise<User | null>;
  updateStatus(user: User): Promise<void>;
}

// Answers only for an active user's exact (issuer, subject) pair: it cannot list anything.
export interface IdentityDirectory {
  resolve(issuer: string, subject: string): Promise<{ userId: string; entityId: string } | null>;
}
