import { and, desc, eq, isNotNull, type SQL } from 'drizzle-orm';
import { auditParticipants, audits } from './audits.schema.ts';
import type { Transaction } from './lock-audit.ts';

// The join brings the part of the user in each audit. Without includeAll it is also the filter: an
// audit they do not take part in is never read.
export const viewsOf = (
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

// The most recent first.
export const recentViewsOf = (
  tx: Transaction,
  entityId: string,
  userId: string,
  includeAll: boolean,
  limit: number,
) =>
  viewsOf(tx, entityId, userId, includeAll)
    .orderBy(desc(audits.createdAt), desc(audits.id))
    .limit(limit);
