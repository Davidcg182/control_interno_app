export const emailKinds = ['invitation', 'reminder'] as const;
export type EmailKind = (typeof emailKinds)[number];

// expired: a resend replaced it. A delivery never stores the address or the text of the message.
export const emailStatuses = ['pending', 'sent', 'failed', 'expired'] as const;
export type EmailStatus = (typeof emailStatuses)[number];

export const mailFailures = ['mail_unavailable', 'mail_rejected'] as const;
export type MailFailure = (typeof mailFailures)[number];

// account_conflict: the account with that email belongs to somebody else.
export const accountFailures = ['identity_unavailable', 'account_conflict'] as const;
export type AccountFailure = (typeof accountFailures)[number];

export type DeliveryFailure = MailFailure | AccountFailure;

export const resendCooldownSeconds = 60;

// A sender that died between claiming and settling leaves a pending delivery behind.
export const staleClaimMinutes = 10;

export const isStaleClaim = (updatedAt: Date, now: Date): boolean =>
  now.getTime() - updatedAt.getTime() > staleClaimMinutes * 60_000;

// Guards against flooding someone's inbox; a failed send can be retried at once.
export function canResend(last: { status: EmailStatus; createdAt: Date } | null, now: Date) {
  if (!last || last.status === 'failed') return true;
  return now.getTime() - last.createdAt.getTime() >= resendCooldownSeconds * 1000;
}
