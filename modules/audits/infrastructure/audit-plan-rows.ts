import { and, desc, eq } from 'drizzle-orm';
import { type AuditPlanRecord, completeAuditPlan } from '../application/index.ts';
import { auditPlans, auditRegulations } from './audits.schema.ts';
import type { Transaction } from './lock-audit.ts';

export const choice = (entityId: string, auditId: string) =>
  and(eq(auditRegulations.entityId, entityId), eq(auditRegulations.auditId, auditId));

export const selectionOf = (tx: Transaction, entityId: string, auditId: string) =>
  tx
    .select({ code: auditRegulations.code, addedBy: auditRegulations.addedBy })
    .from(auditRegulations)
    .where(choice(entityId, auditId))
    .orderBy(auditRegulations.code);

export const planColumns = {
  id: auditPlans.id,
  version: auditPlans.version,
  revision: auditPlans.revision,
  content: auditPlans.content,
  updatedBy: auditPlans.updatedBy,
  updatedAt: auditPlans.updatedAt,
  lastChangeId: auditPlans.lastChangeId,
};

export const planRecordOf = (
  row:
    | (Omit<AuditPlanRecord, 'content'> & { content: Partial<AuditPlanRecord['content']> })
    | undefined,
): AuditPlanRecord | null => (row ? { ...row, content: completeAuditPlan(row.content) } : null);

export const lastPlanOf = async (tx: Transaction, entityId: string, auditId: string) => {
  const [row] = await tx
    .select(planColumns)
    .from(auditPlans)
    .where(and(eq(auditPlans.entityId, entityId), eq(auditPlans.auditId, auditId)))
    .orderBy(desc(auditPlans.version))
    .limit(1);
  return planRecordOf(row);
};
