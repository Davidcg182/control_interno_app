import { err, ok, type Result } from '@app/kernel/result';
import { canEditPlan } from '../domain/audit-participant.ts';
import { type AuditPlanContent, emptyAuditPlan, isPlanApproved } from '../domain/audit-plan.ts';
import type { PlanSigner } from '../domain/drawn-signature.ts';
import { missingForApproval, pendingSignatures } from '../domain/plan-approval.ts';
import type { AuditActor } from './actor.ts';
import { findVisibleAudit } from './audit-access.ts';
import type {
  AuditAccessPolicy,
  AuditRepository,
  AuditTeamDirectory,
  PlanDocumentRecord,
} from './ports.ts';

// Who did something and when. A disabled user has no name in the team.
interface Signed {
  displayName: string | null;
  at: Date;
}

export interface PlanDocumentView extends Signed {
  id: string;
  kind: PlanDocumentRecord['kind'];
}

export interface AuditPlanView {
  // null while nobody has written the plan.
  planId: string | null;
  version: number;
  content: AuditPlanContent;
  // What a change has to send back; 0 while nobody has written the plan.
  revision: number;
  canEdit: boolean;
  // Approves it, adds its signed document and starts a new version.
  canManage: boolean;
  lastChange: Signed | null;
  // The boxes to fill before approving it.
  missing: string[];
  approval: (Signed & { pendingSignatures: PlanSigner[]; documents: PlanDocumentView[] }) | null;
  // The annulled ones, the last one first.
  previousVersions: {
    planId: string;
    version: number;
    annulment: Signed & { reason: string };
    documents: PlanDocumentView[];
  }[];
}

export async function getAuditPlan(
  deps: { audits: AuditRepository; policy: AuditAccessPolicy; team: AuditTeamDirectory },
  input: { actor: AuditActor; auditId: string },
): Promise<Result<AuditPlanView, 'forbidden' | 'not_found'>> {
  const { actor, auditId } = input;
  const { entityId } = actor;
  if (!deps.policy.can(actor, 'audits:audit:read')) return err('forbidden');
  const audit = await findVisibleAudit(deps, actor, auditId);
  if (!audit) return err('not_found');
  const editAny = deps.policy.can(actor, 'audits:audit:update_all');
  const canManage =
    deps.policy.can(actor, 'audits:audit:update') && canEditPlan(audit.role, { editAny });
  const approved = isPlanApproved(audit.completedSteps);

  const plan = await deps.audits.findPlan(entityId, auditId);
  const versions = plan ? await deps.audits.findPlanVersions(entityId, auditId) : [];
  const chosen = await deps.audits.findSelection(entityId, auditId);
  const names = new Map(
    plan ? (await deps.team.listActive(entityId)).map((m) => [m.userId, m.displayName]) : [],
  );
  const signed = (userId: string, at: Date): Signed => ({
    displayName: names.get(userId) ?? null,
    at,
  });
  const documentsOf = (documents: readonly PlanDocumentRecord[]): PlanDocumentView[] =>
    documents.map(({ id, kind, addedBy, createdAt }) => ({
      id,
      kind,
      ...signed(addedBy, createdAt),
    }));
  const inForce = versions.find((v) => v.id === plan?.id);
  const content = plan?.content ?? emptyAuditPlan;
  return ok({
    planId: plan?.id ?? null,
    version: plan?.version ?? 1,
    content,
    revision: plan?.revision ?? 0,
    canEdit: canManage && !approved,
    canManage,
    lastChange: plan && signed(plan.updatedBy, plan.updatedAt),
    missing: approved
      ? []
      : missingForApproval(
          content,
          chosen.map((r) => r.code),
        ),
    approval: inForce?.approval
      ? {
          ...signed(inForce.approval.approvedBy, inForce.approval.approvedAt),
          pendingSignatures: pendingSignatures(
            inForce.documents.flatMap((d) => d.signatures),
            inForce.documents.some((d) => d.kind === 'signed'),
          ),
          documents: documentsOf(inForce.documents),
        }
      : null,
    previousVersions: versions.flatMap(({ id, version, annulment, documents }) =>
      annulment
        ? [
            {
              planId: id,
              version,
              annulment: {
                reason: annulment.reason,
                ...signed(annulment.annulledBy, annulment.annulledAt),
              },
              documents: documentsOf(documents),
            },
          ]
        : [],
    ),
  });
}
