import { describe, expect, it } from 'vitest';
import { invitationExpiry, isInvitationLive } from './invitation.ts';

const invitedAt = new Date('2026-12-12T10:00:00Z');

describe('invitation', () => {
  it('expires seven days after it was made', () => {
    expect(invitationExpiry(invitedAt)).toEqual(new Date('2026-12-19T10:00:00Z'));
  });

  it('is live until its expiry instant, not at it', () => {
    const expiresAt = invitationExpiry(invitedAt);

    expect(isInvitationLive(expiresAt, new Date('2026-12-19T09:59:59Z'))).toBe(true);
    expect(isInvitationLive(expiresAt, expiresAt)).toBe(false);
  });
});
