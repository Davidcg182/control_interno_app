import { type Database, withEntityContext } from '@app/database/client';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { RegulationRequest, RegulationRequestRepository } from '../application/index.ts';
import { regulationRequests } from './regulations.schema.ts';

type RequestRow = typeof regulationRequests.$inferSelect;

function toRequest(row: RequestRow): RegulationRequest {
  const requested = {
    id: row.id,
    entityId: row.entityId,
    kind: row.kind,
    norm: row.norm,
    ...(row.sourceCode ? { sourceCode: row.sourceCode } : {}),
    articlePrefixes: row.articlePrefixes,
    reason: row.reason,
    requestedBy: row.requestedBy,
    requestedAt: row.requestedAt.toISOString(),
  };
  const { status, closureId, closedBy, closedAt, response } = row;
  if (status === 'pending') return { ...requested, status };
  if (!closureId || !closedBy || !closedAt) throw new Error(`Request ${row.id} has no closure`);
  return {
    ...requested,
    status,
    closureId,
    closedBy,
    closedAt: closedAt.toISOString(),
    ...(response ? { response } : {}),
  };
}

export function createDrizzleRegulationRequestRepository(
  db: Database,
): RegulationRequestRepository {
  return {
    save: (request) =>
      withEntityContext(db, request.entityId, async (tx) => {
        const saved = await tx
          .insert(regulationRequests)
          .values({
            ...request,
            articlePrefixes: [...request.articlePrefixes],
            requestedAt: new Date(request.requestedAt),
          })
          .onConflictDoNothing()
          .returning({ id: regulationRequests.id });
        return saved.length > 0;
      }),
    find: (entityId, requestId) =>
      withEntityContext(db, entityId, async (tx) => {
        const [row] = await tx
          .select()
          .from(regulationRequests)
          .where(
            and(eq(regulationRequests.entityId, entityId), eq(regulationRequests.id, requestId)),
          );
        return row ? toRequest(row) : null;
      }),
    list: (entityId) =>
      withEntityContext(db, entityId, async (tx) => {
        const rows = await tx
          .select()
          .from(regulationRequests)
          .where(eq(regulationRequests.entityId, entityId))
          .orderBy(desc(regulationRequests.requestedAt), desc(regulationRequests.id))
          .limit(100);
        return rows.map(toRequest);
      }),
    // An UPDATE that waited for another one evaluates its WHERE again: only one closure wins.
    close: (entityId, requestId, closure) =>
      withEntityContext(db, entityId, async (tx) => {
        const closed = await tx
          .update(regulationRequests)
          .set({ ...closure, closedAt: new Date(closure.closedAt) })
          .where(
            and(
              eq(regulationRequests.entityId, entityId),
              eq(regulationRequests.id, requestId),
              eq(regulationRequests.status, 'pending'),
            ),
          )
          .returning({ id: regulationRequests.id });
        return closed.length > 0;
      }),
    closePending: async (entityId, closure) => {
      await withEntityContext(db, entityId, (tx) =>
        tx
          .update(regulationRequests)
          .set({ ...closure, closedAt: new Date(closure.closedAt) })
          .where(
            and(
              eq(regulationRequests.entityId, entityId),
              eq(regulationRequests.status, 'pending'),
            ),
          ),
      );
    },
    // The function is the only step across entities and answers ids; each entity is then read under
    // its own RLS, one at a time so a long list never takes every connection of the pool.
    listPending: async () => {
      const ids = await db.execute<{ entity_id: string; request_id: string }>(
        sql`select entity_id, request_id from list_pending_regulation_requests()`,
        'objects',
      );
      const byEntity = Map.groupBy(ids, (row) => row.entity_id);
      const found = new Map<string, RegulationRequest>();
      for (const [entityId, rows] of byEntity) {
        const requests = await withEntityContext(db, entityId, (tx) =>
          tx
            .select()
            .from(regulationRequests)
            .where(
              and(
                eq(regulationRequests.entityId, entityId),
                eq(regulationRequests.status, 'pending'),
                inArray(
                  regulationRequests.id,
                  rows.map((row) => row.request_id),
                ),
              ),
            ),
        );
        for (const row of requests) found.set(row.id, toRequest(row));
      }
      return ids.flatMap((row) => found.get(row.request_id) ?? []);
    },
  };
}
