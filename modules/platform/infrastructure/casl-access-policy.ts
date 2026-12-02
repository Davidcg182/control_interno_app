import { createMongoAbility, type MongoQuery, subject as tagSubject } from '@casl/ability';
import type { AccessPolicy, Actor } from '../application/index.ts';

// A capability that only applies to some subjects of a type (e.g. audits the actor takes part in).
export interface ConditionedRule {
  readonly capability: string;
  readonly subjectType: string;
  readonly conditions: (actor: Actor) => MongoQuery;
}

// The whole capability text is the CASL action, so 'manage' never appears (Capability rejects it)
// and 'all' is only the subject of unconditioned grants.
function abilityFor(actor: Actor, conditionedRules: readonly ConditionedRule[]) {
  return createMongoAbility(
    actor.capabilities.flatMap((capability) => {
      const conditioned = conditionedRules.filter((rule) => rule.capability === capability);
      if (conditioned.length === 0) return [{ action: capability, subject: 'all' }];
      return conditioned.map((rule) => ({
        action: capability,
        subject: rule.subjectType,
        conditions: rule.conditions(actor),
      }));
    }),
  );
}

export function createCaslAccessPolicy(
  conditionedRules: readonly ConditionedRule[] = [],
): AccessPolicy {
  return {
    can: (actor, capability, subject) => {
      const ability = abilityFor(actor, conditionedRules);
      if (!subject) return ability.can(capability, 'all');
      return ability.can(capability, tagSubject(subject.type, { ...subject.attributes }));
    },
  };
}
