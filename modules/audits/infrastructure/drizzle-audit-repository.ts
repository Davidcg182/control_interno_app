import { type Database, withEntityContext } from '@app/database/client';
import { err, ok } from '@app/kernel/result';
import { and, desc, eq, inArray, isNotNull, ne, sql, type SQL } from 'drizzle-orm';
import {
  type AuditPlanRecord,
  type AuditRepository,
  codesInCriteria,
  completeAuditPlan,
} from '../application/index.ts';
import {
  auditFormVersions,
  auditParticipants,
  auditPlans,
  auditRegulations,
  audits,
  auditPlanSuggestionDecisions,
} from './audits.schema.ts';
import { latestProposalOf } from './drizzle-audit-plan-proposals.ts';
import { lockAudit, type Transaction } from './lock-audit.ts';

// The join brings the part of the user in each audit. Without includeAll it is also the filter: an
// audit they do not take part in is never read.
const viewsOf = (
  tx: Transaction,
  entityId: string,
  userId: string,
  includeAll: boolean,
  ...extra: SQL[]
) =>
  tx
    .select({
      id: audits.id,
      title: audits.title,
      type: audits.type,
      role: auditParticipants.role,
      createdAt: audits.createdAt,
      completedSteps: audits.completedSteps,
    })
    .from(audits)
    .leftJoin(
      auditParticipants,
      and(
        eq(auditParticipants.entityId, audits.entityId),
        eq(auditParticipants.auditId, audits.id),
        eq(auditParticipants.userId, userId),
      ),
    )
    .where(
      and(
        eq(audits.entityId, entityId),
        includeAll ? undefined : isNotNull(auditParticipants.userId),
        ...extra,
      ),
    );

const participation = (entityId: string, auditId: string) =>
  and(eq(auditParticipants.entityId, entityId), eq(auditParticipants.auditId, auditId));

const choice = (entityId: string, auditId: string) =>
  and(eq(auditRegulations.entityId, entityId), eq(auditRegulations.auditId, auditId));

const selectionOf = (tx: Transaction, entityId: string, auditId: string) =>
  tx
    .select({ code: auditRegulations.code, addedBy: auditRegulations.addedBy })
    .from(auditRegulations)
    .where(choice(entityId, auditId))
    .orderBy(auditRegulations.code);

const planColumns = {
  id: auditPlans.id,
  version: auditPlans.version,
  revision: auditPlans.revision,
  content: auditPlans.content,
  updatedBy: auditPlans.updatedBy,
  updatedAt: auditPlans.updatedAt,
  lastChangeId: auditPlans.lastChangeId,
};

const planRecordOf = (
  row:
    | (Omit<AuditPlanRecord, 'content'> & { content: Partial<AuditPlanRecord['content']> })
    | undefined,
): AuditPlanRecord | null => (row ? { ...row, content: completeAuditPlan(row.content) } : null);

const lastPlanOf = async (tx: Transaction, entityId: string, auditId: string) => {
  const [row] = await tx
    .select(planColumns)
    .from(auditPlans)
    .where(and(eq(auditPlans.entityId, entityId), eq(auditPlans.auditId, auditId)))
    .orderBy(desc(auditPlans.version))
    .limit(1);
  return planRecordOf(row);
};

export function createDrizzleAuditRepository(db: Database): AuditRepository {
  return {
    create: (audit, lead) =>
      withEntityContext(db, audit.entityId, async (tx) => {
        const { id, entityId, title, type } = audit;
        const inserted = await tx
          .insert(audits)
          .values({ id, entityId, title, type })
          .onConflictDoNothing()
          .returning({ id: audits.id });
        // A repeat adds no lead: by then someone else may lead the audit.
        if (inserted.length === 0) return;
        await tx.insert(auditParticipants).values({ ...lead });
      }),
    findVisible: async (entityId, auditId, userId, includeAll) => {
      const [found] = await withEntityContext(db, entityId, (tx) =>
        viewsOf(tx, entityId, userId, includeAll, eq(audits.id, auditId)),
      );
      return found ?? null;
    },
    listVisible: (entityId, userId, includeAll, limit) =>
      withEntityContext(db, entityId, (tx) =>
        viewsOf(tx, entityId, userId, includeAll)
          .orderBy(desc(audits.createdAt), desc(audits.id))
          .limit(limit),
      ),
    listParticipants: (entityId, auditId) =>
      withEntityContext(db, entityId, (tx) =>
        tx
          .select({ userId: auditParticipants.userId, role: auditParticipants.role })
          .from(auditParticipants)
          .where(participation(entityId, auditId)),
      ),
    addParticipant: (participant) =>
      withEntityContext(db, participant.entityId, async (tx) => {
        const added = await tx
          .insert(auditParticipants)
          .values({ ...participant })
          .onConflictDoNothing({
            target: [
              auditParticipants.entityId,
              auditParticipants.auditId,
              auditParticipants.userId,
            ],
          })
          .returning({ userId: auditParticipants.userId });
        return added.length > 0;
      }),
    removeParticipant: (entityId, auditId, userId) =>
      withEntityContext(db, entityId, async (tx) => {
        const removed = await tx
          .delete(auditParticipants)
          .where(
            and(
              participation(entityId, auditId),
              eq(auditParticipants.userId, userId),
              ne(auditParticipants.role, 'lead_auditor'),
            ),
          )
          .returning({ userId: auditParticipants.userId });
        return removed.length > 0;
      }),
    assignLead: (lead) =>
      withEntityContext(db, lead.entityId, async (tx) => {
        const { entityId, auditId, userId } = lead;
        if (!(await lockAudit(tx, entityId, auditId))) return null;
        const leads = and(
          participation(entityId, auditId),
          eq(auditParticipants.role, 'lead_auditor'),
        );
        const [current] = await tx
          .select({ userId: auditParticipants.userId })
          .from(auditParticipants)
          .where(leads);
        if (!current) throw new Error('Audit without a lead');
        if (current.userId === userId) return null;
        // Demote first: the one-lead index is checked row by row.
        await tx.update(auditParticipants).set({ role: 'auditor' }).where(leads);
        await tx
          .insert(auditParticipants)
          .values({ ...lead })
          .onConflictDoUpdate({
            target: [
              auditParticipants.entityId,
              auditParticipants.auditId,
              auditParticipants.userId,
            ],
            set: { role: 'lead_auditor' },
          });
        return { previousLeadUserId: current.userId };
      }),
    findSelection: (entityId, auditId) =>
      withEntityContext(db, entityId, (tx) => selectionOf(tx, entityId, auditId)),
    updateSelection: (entityId, auditId, decide) =>
      withEntityContext(db, entityId, async (tx) => {
        if (!(await lockAudit(tx, entityId, auditId))) return err('not_found');
        const plan = await lastPlanOf(tx, entityId, auditId);
        const decided = decide(
          await selectionOf(tx, entityId, auditId),
          plan ? codesInCriteria(plan.content) : [],
        );
        if (!decided.ok) return decided;
        const { added, removed } = decided.value;
        if (removed.length > 0) {
          await tx
            .delete(auditRegulations)
            .where(and(choice(entityId, auditId), inArray(auditRegulations.code, [...removed])));
        }
        if (added.length > 0) {
          await tx
            .insert(auditRegulations)
            .values(added.map(({ code, addedBy }) => ({ entityId, auditId, code, addedBy })));
        }
        return decided;
      }),
    updateProgress: (entityId, auditId, decide) =>
      withEntityContext(db, entityId, async (tx) => {
        const locked = await lockAudit(tx, entityId, auditId);
        if (!locked) return err('not_found');
        const decided = decide(locked.completedSteps);
        if (!decided.ok) return decided;
        await tx
          .update(audits)
          .set({ completedSteps: decided.value })
          .where(and(eq(audits.entityId, entityId), eq(audits.id, auditId)));
        return decided;
      }),
    findPlan: (entityId, auditId) =>
      withEntityContext(db, entityId, (tx) => lastPlanOf(tx, entityId, auditId)),
    updatePlan: (entityId, auditId, { planId, changeId, userId }, decide) =>
      withEntityContext(db, entityId, async (tx) => {
        const locked = await lockAudit(tx, entityId, auditId);
        if (!locked) return err('not_found');
        const plan = await lastPlanOf(tx, entityId, auditId);
        const chosen = await selectionOf(tx, entityId, auditId);
        const proposal = await latestProposalOf(tx, entityId, auditId);
        const decided = decide({
          plan,
          chosenCodes: chosen.map((r) => r.code),
          completedSteps: locked.completedSteps,
          proposal,
        });
        if (!decided.ok) return decided;
        const { changed, revision, content, decisions } = decided.value;
        const used = decisions.map((d) => ({ ...d, decidedBy: userId }));
        if (proposal && used.length > 0) {
          await tx
            .insert(auditPlanSuggestionDecisions)
            .values(used.map((d) => ({ ...d, entityId, proposalId: proposal.id })));
        }
        const after = proposal && { ...proposal, decisions: [...proposal.decisions, ...used] };
        if (!changed) return ok({ changed, plan, proposal: after });
        const written = { revision, content, updatedBy: userId, lastChangeId: changeId };
        const [row] = plan
          ? await tx
              .update(auditPlans)
              .set({ ...written, updatedAt: sql`now()` })
              .where(and(eq(auditPlans.entityId, entityId), eq(auditPlans.id, plan.id)))
              .returning(planColumns)
          : await tx
              .insert(auditPlans)
              .values({ ...written, id: planId, entityId, auditId, version: 1 })
              .returning(planColumns);
        return ok({ changed, plan: planRecordOf(row), proposal: after });
      }),
    findFormVersion: async (entityId, auditId, formCode) => {
      const [found] = await withEntityContext(db, entityId, (tx) =>
        tx
          .select({ versionId: auditFormVersions.versionId })
          .from(auditFormVersions)
          .where(
            and(
              eq(auditFormVersions.entityId, entityId),
              eq(auditFormVersions.auditId, auditId),
              eq(auditFormVersions.formCode, formCode),
            ),
          ),
      );
      return found?.versionId ?? null;
    },
    pinFormVersion: async (entityId, auditId, formCode, versionId) => {
      await withEntityContext(db, entityId, (tx) =>
        tx
          .insert(auditFormVersions)
          .values({ entityId, auditId, formCode, versionId })
          .onConflictDoUpdate({
            target: [
              auditFormVersions.entityId,
              auditFormVersions.auditId,
              auditFormVersions.formCode,
            ],
            set: { versionId, pinnedAt: sql`now()` },
          }),
      );
    },
  };
}
