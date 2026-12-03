export type {
  ActivityOrigin,
  ActivitySubject,
  RecordedActivity,
} from '../domain/activity-log-entry.ts';
export { IdempotencyKey } from '../domain/idempotency-key.ts';
export type { AccessPolicy, AccessSubject } from './access-policy.ts';
export type { Actor } from './actor.ts';
export { claimIdempotencyKey, type ClaimIdempotencyKeyInput } from './claim-idempotency-key.ts';
export { createRole } from './create-role.ts';
export { disableUser } from './disable-user.ts';
export { endSession } from './end-session.ts';
export { linkExternalIdentity } from './link-external-identity.ts';
export type {
  ActivityLog,
  EntityRepository,
  IdempotencyKeyStore,
  IdentityDirectory,
  RoleRepository,
  SessionStore,
  UserRepository,
} from './ports.ts';
export { purgeExpiredSessions } from './purge-expired-sessions.ts';
export { idempotencyKeyMaxAgeMs, purgeIdempotencyKeys } from './purge-idempotency-keys.ts';
export { provisionEntity, type RoleTemplate } from './provision-entity.ts';
export { type RecordActivityInput, recordActivity } from './record-activity.ts';
export { registerUser, type RegisterUserError } from './register-user.ts';
export { resolveActor } from './resolve-actor.ts';
export { resumeSession } from './resume-session.ts';
export { startSession, type SessionDeps } from './start-session.ts';
