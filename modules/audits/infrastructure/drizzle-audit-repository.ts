import { type Database, withEntityContext } from '@app/database/client';
import { and, desc, eq, isNotNull, type SQL } from 'drizzle-orm';
import type { AuditRepository } from '../application/index.ts';
import { auditParticipants, auditRegulations, audits } from './audits.schema.ts';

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

export function createDrizzleAuditRepository(db: Database): AuditRepository {
  return {
    create: (audit, lead) =>
      withEntityContext(db, audit.entityId, async (tx) => {
        const { id, entityId, title, type } = audit;
        await tx.insert(audits).values({ id, entityId, title, type }).onConflictDoNothing();
        await tx
          .insert(auditParticipants)
          .values({ ...lead })
          .onConflictDoNothing({
            target: [
              auditParticipants.entityId,
              auditParticipants.auditId,
              auditParticipants.userId,
            ],
          });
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
          .where(and(participation(entityId, auditId), eq(auditParticipants.userId, userId)))
          .returning({ userId: auditParticipants.userId });
        return removed.length > 0;
      }),
    findSelection: (entityId, auditId) =>
      withEntityContext(db, entityId, async (tx) =>
        (
          await tx
            .select({ code: auditRegulations.code })
            .from(auditRegulations)
            .where(
              and(eq(auditRegulations.entityId, entityId), eq(auditRegulations.auditId, auditId)),
            )
            .orderBy(auditRegulations.code)
        ).map((r) => r.code),
      ),
    saveSelection: (entityId, { auditId, codes }) =>
      withEntityContext(db, entityId, async (tx) => {
        await tx
          .delete(auditRegulations)
          .where(
            and(eq(auditRegulations.entityId, entityId), eq(auditRegulations.auditId, auditId)),
          );
        if (codes.length === 0) return;
        await tx
          .insert(auditRegulations)
          .values(codes.map((code) => ({ entityId, auditId, code })));
      }),
  };
}
