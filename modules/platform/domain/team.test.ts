import { describe, expect, it } from 'vitest';
import { type AdminCandidate, canGrant, checkAdminLimits } from './team.ts';

const now = new Date('2026-12-12T10:00:00Z');
const later = new Date('2026-12-19T10:00:00Z');
const earlier = new Date('2026-12-01T10:00:00Z');
const admin = ['platform:role:assign', 'audits:access'];
const plain = ['audits:access'];

const member = (
  userId: string,
  capabilities: string[],
  status: AdminCandidate['status'] = 'active',
  invitationExpiresAt: Date | null = status === 'invited' ? later : null,
): AdminCandidate => ({ userId, capabilities, status, invitationExpiresAt });

describe('checkAdminLimits', () => {
  it.each([
    ['demoting the only active admin', [member('a', admin)], member('a', plain)],
    ['disabling the only active admin', [member('a', admin)], member('a', admin, 'disabled')],
    [
      'demoting the only active admin while another is only invited',
      [member('a', admin), member('b', admin, 'invited')],
      member('a', plain),
    ],
    [
      'demoting the only active admin while another is disabled',
      [member('a', admin), member('b', admin, 'disabled')],
      member('a', plain),
    ],
  ])('keeps one active admin: rejects %s', (_case, members, next) => {
    expect(checkAdminLimits(members, next, now)).toEqual({
      ok: false,
      error: 'last_admin_required',
    });
  });

  it.each([
    [
      'inviting a third admin',
      [member('a', admin), member('b', admin)],
      member('c', admin, 'invited'),
    ],
    [
      'inviting an admin while one is active and one invited',
      [member('a', admin), member('b', admin, 'invited')],
      member('c', admin, 'invited'),
    ],
    [
      'promoting a third admin',
      [member('a', admin), member('b', admin), member('c', plain)],
      member('c', admin),
    ],
    [
      'enabling a third admin',
      [member('a', admin), member('b', admin), member('c', admin, 'disabled')],
      member('c', admin),
    ],
  ])('allows at most two admins: rejects %s', (_case, members, next) => {
    expect(checkAdminLimits(members, next, now)).toEqual({
      ok: false,
      error: 'admin_limit_reached',
    });
  });

  it.each([
    ['inviting the first admin of a new entity', [], member('a', admin, 'invited')],
    ['inviting a second admin', [member('a', admin)], member('b', admin, 'invited')],
    [
      'demoting one of two active admins',
      [member('a', admin), member('b', admin)],
      member('a', plain),
    ],
    [
      'inviting an admin when the other invitation expired',
      [member('a', admin), member('b', admin, 'invited', earlier)],
      member('c', admin, 'invited'),
    ],
    [
      'inviting an admin when the other one is disabled',
      [member('a', admin), member('b', admin, 'disabled')],
      member('c', admin, 'invited'),
    ],
    [
      'a change that does not touch admins of an entity still without an active one',
      [member('a', admin, 'invited')],
      member('b', plain, 'invited'),
    ],
    [
      'demoting one of three active admins left by an older rule',
      [member('a', admin), member('b', admin), member('c', admin)],
      member('c', plain),
    ],
  ])('accepts %s', (_case, members, next) => {
    expect(checkAdminLimits(members, next, now)).toEqual({ ok: true, value: undefined });
  });
});

describe('canGrant', () => {
  it.each([
    ['the same capabilities', admin, admin, true],
    ['fewer capabilities', admin, plain, true],
    ['no capability at all', plain, [], true],
    ['one the actor lacks', plain, admin, false],
  ])('answers for %s', (_case, actor, target, expected) => {
    expect(canGrant(actor, target)).toBe(expected);
  });
});
