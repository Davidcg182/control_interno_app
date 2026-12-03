import { type Database, withEntityContext } from '@app/database/client';
import { and, eq, sql } from 'drizzle-orm';
import { IdempotencyKey, type IdempotencyKeyStore } from '../application/index.ts';
import { idempotencyKeys } from './platform.schema.ts';

export function createDrizzleIdempotencyKeyStore(db: Database): IdempotencyKeyStore {
  return {
    claim: (key) =>
      withEntityContext(db, key.entityId, async (tx) => {
        const { entityId, userId, operation, requestHash, resourceId } = key;
        await tx
          .insert(idempotencyKeys)
          .values({ entityId, userId, key: key.key, operation, requestHash, resourceId })
          .onConflictDoNothing();
        const [stored] = await tx
          .select()
          .from(idempotencyKeys)
          .where(
            and(
              eq(idempotencyKeys.entityId, entityId),
              eq(idempotencyKeys.userId, userId),
              eq(idempotencyKeys.key, key.key),
            ),
          );
        if (!stored) throw new Error('Idempotency key vanished right after its insert');
        return IdempotencyKey.claim(stored);
      }),
    purgeOlderThan: async (maxAgeMs) => {
      const [row] = await db.execute<{ purged: number }>(
        sql`select purge_idempotency_keys(make_interval(secs => ${maxAgeMs / 1000})) as purged`,
        'objects',
      );
      return row?.purged ?? 0;
    },
  };
}
