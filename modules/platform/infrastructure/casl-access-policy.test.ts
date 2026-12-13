import { describe, expect, it } from 'vitest';
import type { Actor } from '../application/index.ts';
import { createCaslAccessPolicy } from './casl-access-policy.ts';

const actor: Actor = {
  userId: 'user-ana',
  entityId: 'entity-a',
  capabilities: ['audits:access', 'audits:audit:create', 'audits:audit:read'],
  displayName: 'Ana',
  modules: ['audits'],
};

const audit = (participantIds: string[]) => ({ type: 'Audit', attributes: { participantIds } });

describe('CASL access policy', () => {
  const policy = createCaslAccessPolicy();

  it.each(actor.capabilities)('grants %s, which the actor holds', (capability) => {
    expect(policy.can(actor, capability)).toBe(true);
  });

  it.each(['audits:audit:delete', 'procurement:access', 'manage', 'all'])(
    'denies %s, which the actor does not hold',
    (capability) => {
      expect(policy.can(actor, capability)).toBe(false);
    },
  );

  it('grants an unconditioned capability on any subject', () => {
    expect(policy.can(actor, 'audits:audit:read', audit([]))).toBe(true);
  });

  it('denies everything to an actor without capabilities', () => {
    expect(policy.can({ ...actor, capabilities: [] }, 'audits:access')).toBe(false);
  });

  describe('with a conditioned rule (participation, as F0-07 will add)', () => {
    const conditioned = createCaslAccessPolicy([
      {
        capability: 'audits:audit:read',
        subjectType: 'Audit',
        conditions: (a) => ({ participantIds: { $in: [a.userId] } }),
      },
    ]);

    it('grants on the subject that meets the condition', () => {
      expect(conditioned.can(actor, 'audits:audit:read', audit(['user-ana', 'user-luis']))).toBe(
        true,
      );
    });

    it('denies on the subject that does not', () => {
      expect(conditioned.can(actor, 'audits:audit:read', audit(['user-luis']))).toBe(false);
    });

    it('still requires the actor to hold the capability', () => {
      const withoutRead = { ...actor, capabilities: ['audits:access'] };

      expect(conditioned.can(withoutRead, 'audits:audit:read', audit(['user-ana']))).toBe(false);
    });

    it('leaves the other capabilities unconditioned', () => {
      expect(conditioned.can(actor, 'audits:audit:create', audit(['user-luis']))).toBe(true);
    });
  });
});
