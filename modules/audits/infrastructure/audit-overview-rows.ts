import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import {
  type AuditOverviewRecord,
  completeAuditPlan,
  isPlanApproved,
} from '../application/index.ts';
import { recentViewsOf } from './audit-views.ts';
import {
  auditParticipants,
  auditPlanAnnulments,
  auditPlanDocuments,
  auditPlans,
  auditRegulations,
} from './audits.schema.ts';
import type { Transaction } from './lock-audit.ts';

const leadsOf = (tx: Transaction, entityId: string, auditIds: string[]) =>
  tx
    .select({ auditId: auditParticipants.auditId, userId: auditParticipants.userId })
    .from(auditParticipants)
    .where(
      and(
        eq(auditParticipants.entityId, entityId),
        inArray(auditParticipants.auditId, auditIds),
        eq(auditParticipants.role, 'lead_auditor'),
      ),
    );

const normsOf = (tx: Transaction, entityId: string, auditIds: string[]) =>
  tx
    .select({ auditId: auditRegulations.auditId, code: auditRegulations.code })
    .from(auditRegulations)
    .where(
      and(eq(auditRegulations.entityId, entityId), inArray(auditRegulations.auditId, auditIds)),
    )
    .orderBy(auditRegulations.code);

const lastPlansOf = (tx: Transaction, entityId: string, auditIds: string[]) =>
  tx
    .selectDistinctOn([auditPlans.auditId], {
      auditId: auditPlans.auditId,
      version: auditPlans.version,
      content: auditPlans.content,
    })
    .from(auditPlans)
    .where(and(eq(auditPlans.entityId, entityId), inArray(auditPlans.auditId, auditIds)))
    .orderBy(auditPlans.auditId, desc(auditPlans.version));

const documentsInForceOf = (tx: Transaction, entityId: string, auditIds: string[]) =>
  tx
    .select({
      auditId: auditPlans.auditId,
      kind: auditPlanDocuments.kind,
      signatures: auditPlanDocuments.signatures,
    })
    .from(auditPlanDocuments)
    .innerJoin(
      auditPlans,
      and(
        eq(auditPlans.entityId, auditPlanDocuments.entityId),
        eq(auditPlans.id, auditPlanDocuments.planId),
      ),
    )
    .leftJoin(
      auditPlanAnnulments,
      and(
        eq(auditPlanAnnulments.entityId, auditPlans.entityId),
        eq(auditPlanAnnulments.planId, auditPlans.id),
      ),
    )
    .where(
      and(
        eq(auditPlanDocuments.entityId, entityId),
        inArray(auditPlans.auditId, auditIds),
        isNull(auditPlanAnnulments.planId),
      ),
    );

// One query by kind of row, never one by audit.
export async function listOverviewOf(
  tx: Transaction,
  entityId: string,
  userId: string,
  includeAll: boolean,
  limit: number,
): Promise<AuditOverviewRecord[]> {
  const views = await recentViewsOf(tx, entityId, userId, includeAll, limit);
  if (views.length === 0) return [];
  const idsWhere = (approved: boolean) =>
    views.filter((v) => isPlanApproved(v.completedSteps) === approved).map((v) => v.id);
  const open = idsWhere(false);
  const approved = idsWhere(true);

  const leads = await leadsOf(
    tx,
    entityId,
    views.map((v) => v.id),
  );
  const norms = open.length > 0 ? await normsOf(tx, entityId, open) : [];
  const plans = open.length > 0 ? await lastPlansOf(tx, entityId, open) : [];
  const documents = approved.length > 0 ? await documentsInForceOf(tx, entityId, approved) : [];

  const leadByAudit = new Map(leads.map((l) => [l.auditId, l.userId]));
  const planByAudit = new Map(plans.map((p) => [p.auditId, p]));
  const normsByAudit = Map.groupBy(norms, (n) => n.auditId);
  const documentsByAudit = Map.groupBy(documents, (d) => d.auditId);
  return views.map((view) => {
    const leadUserId = leadByAudit.get(view.id);
    if (!leadUserId) throw new Error('Audit without a lead');
    const plan = planByAudit.get(view.id);
    const kept = documentsByAudit.get(view.id) ?? [];
    return {
      ...view,
      leadUserId,
      plan: plan ? { version: plan.version, content: completeAuditPlan(plan.content) } : null,
      chosenCodes: (normsByAudit.get(view.id) ?? []).map((n) => n.code),
      drawn: kept.flatMap((d) => d.signatures),
      hasSignedDocument: kept.some((d) => d.kind === 'signed'),
    };
  });
}
