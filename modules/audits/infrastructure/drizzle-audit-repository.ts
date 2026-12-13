import { type Database, withEntityContext } from '@app/database/client';
import { and, desc, eq, type SQL } from 'drizzle-orm';
import type { AuditRepository } from '../application/index.ts';
import { auditParticipants, auditRegulations, audits } from './audits.schema.ts';

type Transaction = Parameters<Parameters<typeof withEntityContext>[2]>[0];

// The participation join is the filter: an audit the user does not take part in is never read.
const viewsOf = (tx: Transaction, entityId: string, userId: string, ...extra: SQL[]) =>
  tx
    .select({
      id: audits.id,
      title: audits.title,
      type: audits.type,
      role: auditParticipants.role,
      createdAt: audits.createdAt,
    })
    .from(audits)
    .innerJoin(
      auditParticipants,
      and(
        eq(auditParticipants.entityId, audits.entityId),
        eq(auditParticipants.auditId, audits.id),
      ),
    )
    .where(and(eq(audits.entityId, entityId), eq(auditParticipants.userId, userId), ...extra));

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
    findForParticipant: async (entityId, auditId, userId) => {
      const [found] = await withEntityContext(db, entityId, (tx) =>
        viewsOf(tx, entityId, userId, eq(audits.id, auditId)),
      );
      return found ?? null;
    },
    listForParticipant: (entityId, userId, limit) =>
      withEntityContext(db, entityId, (tx) =>
        viewsOf(tx, entityId, userId).orderBy(desc(audits.createdAt), desc(audits.id)).limit(limit),
      ),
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
