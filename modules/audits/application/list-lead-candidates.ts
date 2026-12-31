import { err, ok, type Result } from '@app/kernel/result';
import type { AuditActor } from './actor.ts';
import type { AuditAccessPolicy, AuditTeamDirectory } from './ports.ts';

export interface LeadCandidate {
  userId: string;
  displayName: string;
}

export async function listLeadCandidates(
  deps: { policy: AuditAccessPolicy; team: AuditTeamDirectory },
  input: { actor: AuditActor },
): Promise<Result<LeadCandidate[], 'forbidden'>> {
  const { actor } = input;
  const mayName = ['audits:audit:create', 'audits:participant:assign_all'].some((capability) =>
    deps.policy.can(actor, capability),
  );
  if (!mayName) return err('forbidden');
  const members = await deps.team.listActive(actor.entityId);
  return ok(
    members
      .filter((m) => m.canEdit)
      .map(({ userId, displayName }) => ({ userId, displayName }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName, 'es')),
  );
}
