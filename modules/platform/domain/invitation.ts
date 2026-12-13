export const invitationLifetimeDays = 7;

const dayMs = 24 * 60 * 60 * 1000;

export const invitationExpiry = (invitedAt: Date): Date =>
  new Date(invitedAt.getTime() + invitationLifetimeDays * dayMs);

export const isInvitationLive = (expiresAt: Date, now: Date): boolean => now < expiresAt;
