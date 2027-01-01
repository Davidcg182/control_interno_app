import type { withEntityContext } from '@app/database/client';
import { and, eq } from 'drizzle-orm';
import { audits } from './audits.schema.ts';

export type Transaction = Parameters<Parameters<typeof withEntityContext>[2]>[0];

// Simultaneous changes queue on the audit row, so each one sees what the last left. Undefined
// when the entity has no such audit.
export const lockAudit = async (tx: Transaction, entityId: string, auditId: string) => {
  const [locked] = await tx
    .select({ completedSteps: audits.completedSteps })
    .from(audits)
    .where(and(eq(audits.entityId, entityId), eq(audits.id, auditId)))
    .for('update');
  return locked;
};
