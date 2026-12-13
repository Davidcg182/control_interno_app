import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { inject } from 'vitest';
import { createDatabase, type Database } from '../src/client.ts';

export const newEntityId = (): string => randomUUID();

export function runtimeDatabase(maxConnections = 10): {
  db: Database;
  close: () => Promise<void>;
} {
  return createDatabase(inject('runtimeUrl'), { maxConnections });
}

// The owner bypasses RLS (it owns the tables): tests seed and recount through it.
export function ownerPool(): pg.Pool {
  return new pg.Pool({ connectionString: inject('ownerUrl') });
}

// Tests that need a table or function nobody else may see run in a scratch database.
export function withDatabase(url: string, database: string): string {
  const target = new URL(url);
  target.pathname = `/${database}`;
  return target.toString();
}

// TRUNCATE takes ACCESS EXCLUSIVE locks on every table it cascades to, and the shared corpus
// tables are read by other test files at the same time: waiting for them can close a deadlock
// cycle. With a lock timeout under deadlock_timeout the TRUNCATE gives up and retries instead.
export async function ownerQueryWithoutLockWaits(
  pool: pg.Pool,
  statement: string,
): Promise<pg.QueryResult> {
  for (let attempt = 1; ; attempt++) {
    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query(`set local lock_timeout = '200ms'`);
      const result = await client.query(statement);
      await client.query('commit');
      return result;
    } catch (error) {
      await client.query('rollback');
      if ((error as { code?: string }).code !== '55P03' || attempt === 50) throw error;
    } finally {
      client.release();
    }
  }
}
