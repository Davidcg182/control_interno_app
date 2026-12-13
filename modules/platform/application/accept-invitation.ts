import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { EmailAddress } from '../domain/email-address.ts';
import { ExternalIdentity } from '../domain/external-identity.ts';
import type { ActivityLog, InvitationDirectory, TeamRepository } from './ports.ts';
import { recordActivity } from './record-activity.ts';

export type AcceptInvitationError =
  'email_not_verified' | 'no_invitation' | 'malformed_identity' | 'identity_already_linked';

// The first login of an invited person: the provider's verified email is the only proof that the
// invitation is theirs. From then on only (issuer, subject) identifies them.
export async function acceptInvitation(
  deps: { invitations: InvitationDirectory; team: TeamRepository; activityLog: ActivityLog },
  input: {
    issuer: string;
    subject: string;
    email?: string | undefined;
    emailVerified: boolean;
    correlationId?: string;
  },
): Promise<Result<{ userId: string; entityId: string }, AcceptInvitationError>> {
  const { correlationId } = input;
  if (input.email === undefined || !input.emailVerified) return err('email_not_verified');
  const email = EmailAddress.parse(input.email);
  if (!email.ok) return err('no_invitation');
  const identity = ExternalIdentity.create(input);
  if (!identity.ok) return identity;
  const pending = await deps.invitations.findPending(email.value.value);
  if (!pending) return err('no_invitation');
  const { userId, entityId } = pending;
  const activated = await deps.team.activate(entityId, userId, identity.value);
  if (!activated.ok) {
    return err(activated.error === 'not_pending' ? 'no_invitation' : activated.error);
  }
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
