import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import type { ActivityLog, InvitationDirectory, TeamRepository } from './ports.ts';
import { recordActivity } from './record-activity.ts';

export type AcceptInvitationError = 'email_not_verified' | 'no_invitation';

// The first login of an invited person, recognized by the account created with their invitation.
// The verified email proves that whoever set its password reads that inbox.
export async function acceptInvitation(
  deps: { invitations: InvitationDirectory; team: TeamRepository; activityLog: ActivityLog },
  input: {
    issuer: string;
    subject: string;
    emailVerified: boolean;
    correlationId?: string;
  },
): Promise<Result<{ userId: string; entityId: string }, AcceptInvitationError>> {
  const { issuer, subject, correlationId } = input;
  if (!input.emailVerified) return err('email_not_verified');
  const pending = await deps.invitations.findPending({ issuer, subject });
  if (!pending) return err('no_invitation');
  const { userId, entityId } = pending;
  const activated = await deps.team.activate(entityId, userId);
  if (!activated.ok) return err('no_invitation');
  await recordActivity(deps, {
    id: newId(),
    entityId,
    recordedBy: userId,
    origin: 'user',
    action: 'platform:user:joined',
    subject: { type: 'user', id: userId },
    ...(correlationId === undefined ? {} : { correlationId }),
  });
  return ok({ userId, entityId });
}
