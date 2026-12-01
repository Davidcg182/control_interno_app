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
