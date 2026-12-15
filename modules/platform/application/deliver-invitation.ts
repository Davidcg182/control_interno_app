import type { EmailStatus } from '../domain/email-delivery.ts';
import { invitationEmail, type MailContext } from './email-messages.ts';
import type { EmailDeliveryRepository, EntityRepository, Mailer, UserRepository } from './ports.ts';

export interface InvitationMailDeps {
  users: UserRepository;
  entities: EntityRepository;
  emailDeliveries: EmailDeliveryRepository;
  mail: MailContext & { mailer: Mailer };
}

// After the invitation is stored: a failed email never undoes it, the screen offers a resend.
// What the email says comes from the stored invitation, so a retry repeats the same message.
export async function deliverInvitation(
  deps: InvitationMailDeps,
  input: { entityId: string; userId: string; deliveryId: string; roleName: string },
): Promise<EmailStatus> {
  const { entityId, userId, deliveryId, roleName } = input;
  const claim = await deps.emailDeliveries.claim({
    kind: 'invitation',
    id: deliveryId,
    entityId,
    userId,
  });
  if (!claim.claimed) return claim.status;
  const invitee = await deps.users.findById(entityId, userId);
  const entityName = await deps.entities.nameOf(entityId);
  if (!invitee?.email || !invitee.invitationExpiresAt || entityName === null) {
    throw new Error(`Invitation ${userId} cannot be emailed: it is not a stored invitation`);
  }
  const { mailer, ...context } = deps.mail;
  const sent = await mailer.send(
    invitationEmail(context, {
      to: invitee.email,
      entityName,
      roleName,
      expiresAt: invitee.invitationExpiresAt,
    }),
  );
  await deps.emailDeliveries.settle(
    entityId,
    claim.id,
    sent.ok ? { status: 'sent' } : { status: 'failed', failureCode: sent.error },
  );
  return sent.ok ? 'sent' : 'failed';
}
