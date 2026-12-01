import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { NodePgQueryResultHKT } from 'drizzle-orm/node-postgres/session';
import type { PgAsyncTransaction } from 'drizzle-orm/pg-core';
import { Pool } from 'pg';

export type Database = NodePgDatabase;
export type EntityTransaction = PgAsyncTransaction<NodePgQueryResultHKT>;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createDatabase(
  url: string,
  options: { maxConnections: number } = { maxConnections: 10 },
): { db: Database; close: () => Promise<void> } {
  const pool = new Pool({ connectionString: url, max: options.maxConnections });
  return { db: drizzle({ client: pool }), close: () => pool.end() };
}

// The setting is transaction-local (is_local = true): it never leaks to the next user of the
// pooled connection, and it is what Neon's transaction-mode pooler supports.
export async function withEntityContext<T>(
  db: Database,
  entityId: string,
  work: (tx: EntityTransaction) => Promise<T>,
): Promise<T> {
  if (!uuidPattern.test(entityId)) throw new TypeError('Invalid entity id: expected a UUID');
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.entity_id', ${entityId}, true)`);
    return work(tx);
  });
}
