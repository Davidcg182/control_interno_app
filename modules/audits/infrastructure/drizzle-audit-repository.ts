import { type Database, withEntityContext } from '@app/database/client';
import { err } from '@app/kernel/result';
import { and, desc, eq, inArray, isNotNull, ne, sql, type SQL } from 'drizzle-orm';
import type { AuditRepository } from '../application/index.ts';
import { auditFormVersions, auditParticipants, auditRegulations, audits } from './audits.schema.ts';

type Transaction = Parameters<Parameters<typeof withEntityContext>[2]>[0];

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

// Simultaneous changes queue on the audit row, so each one sees what the last left. Undefined
// when the entity has no such audit.
const lockAudit = async (tx: Transaction, entityId: string, auditId: string) => {
  const [locked] = await tx
    .select({ completedSteps: audits.completedSteps })
    .from(audits)
    .where(and(eq(audits.entityId, entityId), eq(audits.id, auditId)))
    .for('update');
  return locked;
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
        const decided = decide(await selectionOf(tx, entityId, auditId));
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
