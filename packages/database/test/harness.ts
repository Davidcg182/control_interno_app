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
