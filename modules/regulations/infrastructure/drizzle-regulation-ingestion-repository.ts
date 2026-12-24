import { type Database, withEntityContext } from '@app/database/client';
import { and, desc, eq } from 'drizzle-orm';
import type { RegulationIngestion, RegulationIngestionRepository } from '../application/index.ts';
import { regulationIngestions } from './regulations.schema.ts';

type IngestionRow = typeof regulationIngestions.$inferSelect;

const toIngestion = (row: IngestionRow): RegulationIngestion => ({
  id: row.id,
  entityId: row.entityId,
  sourceId: row.sourceId,
  status: row.status,
  ...(row.failure ? { failure: row.failure } : {}),
  ...(row.versionId ? { versionId: row.versionId } : {}),
  requestedBy: row.requestedBy,
  startedAt: row.startedAt.toISOString(),
  ...(row.finishedAt ? { finishedAt: row.finishedAt.toISOString() } : {}),
  ...(row.articlePrefixes ? { articlePrefixes: row.articlePrefixes } : {}),
  ...(row.missingArticles ? { missingArticles: row.missingArticles } : {}),
  ...(row.officialVersion && row.sourceFile && row.rawObjectKey
    ? {
        file: {
          officialVersion: row.officialVersion,
          sourceFile: row.sourceFile,
          rawObjectKey: row.rawObjectKey,
        },
      }
    : {}),
});

export function createDrizzleRegulationIngestionRepository(
  db: Database,
): RegulationIngestionRepository {
  return {
    // The partial unique index decides when two requests arrive together.
    start: (ingestion) =>
      withEntityContext(db, ingestion.entityId, async (tx) => {
        const started = await tx
          .insert(regulationIngestions)
          .values({
            id: ingestion.id,
            entityId: ingestion.entityId,
            sourceId: ingestion.sourceId,
            status: ingestion.status,
            requestedBy: ingestion.requestedBy,
            startedAt: new Date(ingestion.startedAt),
            ...ingestion.file,
            ...(ingestion.articlePrefixes
              ? { articlePrefixes: [...ingestion.articlePrefixes] }
              : {}),
          })
          .onConflictDoNothing()
          .returning({ id: regulationIngestions.id });
        return started.length > 0;
      }),
    find: (entityId, ingestionId) =>
      withEntityContext(db, entityId, async (tx) => {
        const [row] = await tx
          .select()
          .from(regulationIngestions)
          .where(
            and(
              eq(regulationIngestions.entityId, entityId),
              eq(regulationIngestions.id, ingestionId),
            ),
          );
        return row ? toIngestion(row) : null;
      }),
    finish: (entityId, ingestionId, { finishedAt, ...result }) =>
      withEntityContext(db, entityId, async (tx) => {
        const missing = 'missingArticles' in result ? result.missingArticles : undefined;
        await tx
          .update(regulationIngestions)
          .set({
            ...result,
            missingArticles: missing ? [...missing] : null,
            finishedAt: new Date(finishedAt),
          })
          .where(
            and(
              eq(regulationIngestions.entityId, entityId),
              eq(regulationIngestions.id, ingestionId),
              eq(regulationIngestions.status, 'running'),
            ),
          );
      }),
    latestBySource: (entityId) =>
      withEntityContext(db, entityId, async (tx) => {
        const rows = await tx
          .selectDistinctOn([regulationIngestions.sourceId])
          .from(regulationIngestions)
          .where(eq(regulationIngestions.entityId, entityId))
          .orderBy(
            regulationIngestions.sourceId,
            desc(regulationIngestions.startedAt),
            desc(regulationIngestions.id),
          );
        return rows.map(toIngestion);
      }),
  };
}
