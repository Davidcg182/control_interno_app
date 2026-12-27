import type { Database } from '@app/database/client';
import { sql } from 'drizzle-orm';
import type { InvitationDirectory } from '../application/index.ts';

// Runs without entity context on purpose: the SECURITY DEFINER functions are the only way in.
export function createPostgresInvitationDirectory(db: Database): InvitationDirectory {
  return {
    findPending: async ({ issuer, subject }) => {
      const [row] = await db.execute<{ user_id: string; entity_id: string }>(
        sql`select user_id, entity_id from find_pending_invitation(${issuer}, ${subject})`,
        'objects',
      );
      return row ? { userId: row.user_id, entityId: row.entity_id } : null;
    },
    releaseExpired: async (email) => {
      await db.execute(sql`select release_expired_invitation(${email})`);
    },
    registeredSince: async (email) => {
      const [row] = await db.execute<{ since: string | Date | null }>(
        sql`select email_registered_since(${email}) as since`,
        'objects',
      );
      return row?.since ? new Date(row.since) : null;
    },
  };
}
