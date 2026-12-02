import type { Database } from '@app/database/client';
import { sql } from 'drizzle-orm';
import type { IdentityDirectory } from '../application/index.ts';

// Runs without entity context on purpose: the SECURITY DEFINER function is the only way in.
export function createPostgresIdentityDirectory(db: Database): IdentityDirectory {
  return {
    resolve: async (issuer, subject) => {
      const [row] = await db.execute<{ user_id: string; entity_id: string }>(
        sql`select user_id, entity_id from resolve_external_identity(${issuer}, ${subject})`,
        'objects',
      );
      return row ? { userId: row.user_id, entityId: row.entity_id } : null;
    },
  };
}
