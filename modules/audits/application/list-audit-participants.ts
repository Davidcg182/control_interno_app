import { err, ok, type Result } from '@app/kernel/result';
import type { AuditParticipantRole } from '../domain/audit-participant.ts';
import type { AuditActor } from './actor.ts';
import { findVisibleAudit, viewFor } from './audit-access.ts';
import type {
  AuditAccessPolicy,
  AuditRepository,
  AuditTeamDirectory,
  AuditTeamMember,
} from './ports.ts';

export interface AuditParticipantView {
  userId: string;
  // Only active users have a name here: a disabled participant keeps their part.
  displayName: string | null;
  role: AuditParticipantRole;
}

export interface AuditParticipantsView {
  participants: AuditParticipantView[];
  canManage: boolean;
  candidates: AuditTeamMember[];
}

const byLeadThenName = (a: AuditParticipantView, b: AuditParticipantView) =>
  Number(b.role === 'lead_auditor') - Number(a.role === 'lead_auditor') ||
  (a.displayName ?? '').localeCompare(b.displayName ?? '', 'es');

export async function listAuditParticipants(
  deps: { audits: AuditRepository; policy: AuditAccessPolicy; team: AuditTeamDirectory },
  input: { actor: AuditActor; auditId: string },
): Promise<Result<AuditParticipantsView, 'forbidden' | 'not_found'>> {
  const { actor, auditId } = input;
  if (!deps.policy.can(actor, 'audits:audit:read')) return err('forbidden');
  const audit = await findVisibleAudit(deps, actor, auditId);
  if (!audit) return err('not_found');
  const canManage = viewFor(deps.policy, actor, audit).canManageParticipants;
  const taking = await deps.audits.listParticipants(actor.entityId, auditId);
  const members = await deps.team.listActive(actor.entityId);
  const names = new Map(members.map((m) => [m.userId, m.displayName]));
  return ok({
    participants: taking
      .map(({ userId, role }) => ({ userId, role, displayName: names.get(userId) ?? null }))
      .sort(byLeadThenName),
    canManage,
    candidates: canManage
      ? members
          .filter((m) => !taking.some((p) => p.userId === m.userId))
          .sort((a, b) => a.displayName.localeCompare(b.displayName, 'es'))
      : [],
  });
}
