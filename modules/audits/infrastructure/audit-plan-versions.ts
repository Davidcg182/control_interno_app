import { type Database, withEntityContext } from '@app/database/client';
import { err, ok } from '@app/kernel/result';
import { and, desc, eq } from 'drizzle-orm';
import type { AuditRepository, PlanVersionRecord } from '../application/index.ts';
import { lastPlanOf, selectionOf } from './audit-plan-rows.ts';
import {
  auditPlanAnnulments,
  auditPlanApprovals,
  auditPlanDocuments,
  auditPlans,
  audits,
} from './audits.schema.ts';
import { lockAudit, type Transaction } from './lock-audit.ts';

const planVersionsOf = async (
  tx: Transaction,
  entityId: string,
  auditId: string,
): Promise<PlanVersionRecord[]> => {
  const ofAudit = and(eq(auditPlans.entityId, entityId), eq(auditPlans.auditId, auditId));
  const versions = await tx
    .select({
      id: auditPlans.id,
      version: auditPlans.version,
      approval: {
        id: auditPlanApprovals.id,
        planRevision: auditPlanApprovals.planRevision,
        approvedBy: auditPlanApprovals.approvedBy,
        approvedAt: auditPlanApprovals.approvedAt,
        formVersionId: auditPlanApprovals.formVersionId,
        regulationVersions: auditPlanApprovals.regulationVersions,
      },
      annulment: {
        reason: auditPlanAnnulments.reason,
        annulledBy: auditPlanAnnulments.annulledBy,
        annulledAt: auditPlanAnnulments.annulledAt,
      },
    })
    .from(auditPlans)
    .leftJoin(
      auditPlanApprovals,
      and(
        eq(auditPlanApprovals.entityId, auditPlans.entityId),
        eq(auditPlanApprovals.planId, auditPlans.id),
      ),
    )
    .leftJoin(
      auditPlanAnnulments,
      and(
        eq(auditPlanAnnulments.entityId, auditPlans.entityId),
        eq(auditPlanAnnulments.planId, auditPlans.id),
      ),
    )
    .where(ofAudit)
    .orderBy(desc(auditPlans.version));
  const documents = await tx
    .select({
      planId: auditPlanDocuments.planId,
      document: {
        id: auditPlanDocuments.id,
        kind: auditPlanDocuments.kind,
        signatures: auditPlanDocuments.signatures,
        objectKey: auditPlanDocuments.objectKey,
        sha256: auditPlanDocuments.sha256,
        sizeBytes: auditPlanDocuments.sizeBytes,
        addedBy: auditPlanDocuments.addedBy,
        createdAt: auditPlanDocuments.createdAt,
      },
    })
    .from(auditPlanDocuments)
    .innerJoin(
      auditPlans,
      and(
        eq(auditPlans.entityId, auditPlanDocuments.entityId),
        eq(auditPlans.id, auditPlanDocuments.planId),
      ),
    )
    .where(ofAudit)
    .orderBy(desc(auditPlanDocuments.createdAt), desc(auditPlanDocuments.id));
  return versions.map((version) => ({
    ...version,
    documents: documents.filter((d) => d.planId === version.id).map((d) => d.document),
  }));
};

const setProgress = (tx: Transaction, entityId: string, auditId: string, completedSteps: number) =>
  tx
    .update(audits)
    .set({ completedSteps })
    .where(and(eq(audits.entityId, entityId), eq(audits.id, auditId)));

// The part of the repository that approves the plan and replaces an approved one.
export const createPlanVersionMethods = (
  db: Database,
): Pick<
  AuditRepository,
  'findPlanVersions' | 'approvePlan' | 'startPlanVersion' | 'addSignedDocument'
> => ({
  findPlanVersions: (entityId, auditId) =>
    withEntityContext(db, entityId, (tx) => planVersionsOf(tx, entityId, auditId)),
  approvePlan: (entityId, auditId, { document, ...approval }, decide) =>
    withEntityContext(db, entityId, async (tx) => {
      const locked = await lockAudit(tx, entityId, auditId);
      if (!locked) return err('not_found');
      const plan = await lastPlanOf(tx, entityId, auditId);
      const chosen = await selectionOf(tx, entityId, auditId);
      const decided = decide({
        plan,
        chosenCodes: chosen.map((r) => r.code),
        completedSteps: locked.completedSteps,
      });
      if (!decided.ok) return decided;
      if (!plan) throw new Error('Approved without a plan');
      await tx
        .insert(auditPlanApprovals)
        .values({ ...approval, entityId, planId: plan.id, planRevision: plan.revision });
      await tx.insert(auditPlanDocuments).values({
        ...document,
        signatures: [...document.signatures],
        entityId,
        planId: plan.id,
        kind: 'approved',
        addedBy: approval.approvedBy,
      });
      await setProgress(tx, entityId, auditId, decided.value);
      return ok(undefined);
    }),
  startPlanVersion: (entityId, auditId, { planId, userId }, decide) =>
    withEntityContext(db, entityId, async (tx) => {
      const locked = await lockAudit(tx, entityId, auditId);
      if (!locked) return err('not_found');
      const decided = decide(locked.completedSteps);
      if (!decided.ok) return decided;
      const plan = await lastPlanOf(tx, entityId, auditId);
      if (!plan) throw new Error('Annulled without a plan');
      const { reason, completedSteps } = decided.value;
      await tx
        .insert(auditPlanAnnulments)
        .values({ entityId, planId: plan.id, reason, annulledBy: userId });
      await tx.insert(auditPlans).values({
        id: planId,
        entityId,
        auditId,
        version: plan.version + 1,
        revision: 1,
        content: plan.content,
        updatedBy: userId,
        // Its activity entry is the one that says the version started.
        lastChangeId: planId,
      });
      await setProgress(tx, entityId, auditId, completedSteps);
      return ok({ previousPlanId: plan.id });
    }),
  addSignedDocument: (entityId, auditId, document, decide) =>
    withEntityContext(db, entityId, async (tx) => {
      if (!(await lockAudit(tx, entityId, auditId))) return err('not_found');
      const versions = await planVersionsOf(tx, entityId, auditId);
      const decided = decide(versions.find((v) => v.id === document.planId));
      if (!decided.ok) return decided;
      await tx
        .insert(auditPlanDocuments)
        .values({ ...document, entityId, kind: 'signed', signatures: [] })
        .onConflictDoNothing({ target: auditPlanDocuments.id });
      return ok(undefined);
    }),
});
