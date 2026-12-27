import type { DeliveryFailure, EmailStatus } from '../domain/email-delivery.ts';
import { invitationEmail, type MailContext } from './email-messages.ts';
import { type AccountDeps, ensureAccount } from './ensure-account.ts';
import type { EmailDeliveryRepository, EntityRepository, Mailer } from './ports.ts';

export interface InvitationMailDeps extends AccountDeps {
  entities: EntityRepository;
  emailDeliveries: EmailDeliveryRepository;
  mail: MailContext & { mailer: Mailer };
}

// After the invitation is stored: a failed account or email never undoes it, the screen offers a
// resend. The provider sends the link to set a password; ours says who invites and until when.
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
  const settle = async (failureCode?: DeliveryFailure): Promise<EmailStatus> => {
    const outcome = failureCode
      ? { status: 'failed' as const, failureCode }
      : { status: 'sent' as const };
    await deps.emailDeliveries.settle(entityId, claim.id, outcome);
    return outcome.status;
  };
  const activation = await ensureAccount(deps, { entityId, userId, email: invitee.email });
  if (!activation.ok) return settle(activation.error);
  const { mailer, ...context } = deps.mail;
  const sent = await mailer.send(
    invitationEmail(context, {
      to: invitee.email,
      entityName,
      roleName,
      expiresAt: invitee.invitationExpiresAt,
      activation: activation.value,
    }),
  );
  return settle(sent.ok ? undefined : sent.error);
}
