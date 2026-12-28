import { createHash, randomBytes } from 'node:crypto';
import { type Database, withEntityContext } from '@app/database/client';
import { and, eq, sql } from 'drizzle-orm';
import type { SessionStore } from '../application/index.ts';
import { Session } from '../domain/session.ts';
import { sessions } from './platform.schema.ts';

interface SessionRow {
  id: string;
  entity_id: string;
  user_id: string;
  issuer: string;
  subject: string;
  created_at: string | Date;
  last_seen_at: string | Date;
  expires_at: string | Date;
}

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');

const toSession = (row: SessionRow) =>
  Session.restore({
    id: row.id,
    entityId: row.entity_id,
    userId: row.user_id,
    issuer: row.issuer,
    subject: row.subject,
    createdAt: new Date(row.created_at),
    lastSeenAt: new Date(row.last_seen_at),
    expiresAt: new Date(row.expires_at),
  });

const sameSession = (entityId: string, sessionId: string) =>
  and(eq(sessions.entityId, entityId), eq(sessions.id, sessionId));

export function createDrizzleSessionStore(db: Database): SessionStore {
  return {
    open: async (session) => {
      const token = randomBytes(32).toString('base64url');
      const { id, entityId, userId, issuer, subject, createdAt, lastSeenAt, expiresAt } = session;
      await withEntityContext(db, entityId, (tx) =>
        tx.insert(sessions).values({
          id,
          entityId,
          tokenHash: hashOf(token),
          userId,
          issuer,
          subject,
          createdAt,
          lastSeenAt,
          expiresAt,
        }),
      );
      return token;
    },
    findByToken: async (token) => {
      const [row] = await db.execute<SessionRow>(
        sql`select * from resolve_session(${hashOf(token)})`,
        'objects',
      );
      return row ? toSession(row) : null;
    },
    touch: async (entityId, sessionId, at) => {
      await withEntityContext(db, entityId, (tx) =>
        tx.update(sessions).set({ lastSeenAt: at }).where(sameSession(entityId, sessionId)),
      );
    },
    remove: async (entityId, sessionId) => {
      await withEntityContext(db, entityId, (tx) =>
        tx.delete(sessions).where(sameSession(entityId, sessionId)),
      );
    },
    removeAllOf: async (entityId) => {
      await withEntityContext(db, entityId, (tx) =>
        tx.delete(sessions).where(eq(sessions.entityId, entityId)),
      );
    },
    purgeExpired: async (idleTimeoutMs) => {
      const [row] = await db.execute<{ purged: number }>(
        sql`select purge_expired_sessions(make_interval(secs => ${idleTimeoutMs / 1000})) as purged`,
        'objects',
      );
      return row?.purged ?? 0;
    },
  };
}
