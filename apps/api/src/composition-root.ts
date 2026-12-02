import { auditsCatalog } from '@app/audits/contracts';
import type { Database } from '@app/database/client';
import {
  createRole,
  disableUser,
  linkExternalIdentity,
  provisionEntity,
  registerUser,
  resolveActor,
  type RoleTemplate,
} from '@app/platform/application';
import {
  createCaslAccessPolicy,
  createDrizzleEntityRepository,
  createDrizzleRoleRepository,
  createDrizzleUserRepository,
  createPostgresIdentityDirectory,
} from '@app/platform/infrastructure';

type InputOf<T> = T extends (deps: never, input: infer I) => unknown ? I : never;

export const moduleCatalogs = [auditsCatalog];

export const defaultRoles: readonly RoleTemplate[] = [
  { name: 'Auditor', capabilities: auditsCatalog.capabilities },
];

export function composePlatform(db: Database) {
  const entities = createDrizzleEntityRepository(db);
  const roles = createDrizzleRoleRepository(db);
  const users = createDrizzleUserRepository(db);
  const identities = createPostgresIdentityDirectory(db);
  const catalogs = moduleCatalogs;

  return {
    entityExists: (entityId: string) => entities.exists(entityId),
    provisionEntity: (input: InputOf<typeof provisionEntity>) =>
      provisionEntity({ entities, catalogs, defaultRoles }, input),
    createRole: (input: InputOf<typeof createRole>) => createRole({ roles, catalogs }, input),
    registerUser: (input: InputOf<typeof registerUser>) => registerUser({ users, roles }, input),
    linkExternalIdentity: (input: InputOf<typeof linkExternalIdentity>) =>
      linkExternalIdentity({ users }, input),
    disableUser: (input: InputOf<typeof disableUser>) => disableUser({ users }, input),
    resolveActor: (input: InputOf<typeof resolveActor>) =>
      resolveActor({ identities, roles, catalogs }, input),
    accessPolicy: createCaslAccessPolicy(),
  };
}
