import type { AuditActivity } from '@app/audits/application';
import { describeAuditActivityLogContract } from '@app/audits/application/testing';
import { ownerPool, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { afterAll } from 'vitest';
import { auditActivityLogOf, composePlatform, noMail } from './composition-root.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();
const platform = composePlatform(db, noMail);

afterAll(async () => {
  await close();
  await owner.end();
});

interface EntryRow {
  id: string;
  entity_id: string;
  recorded_by: string;
  origin: 'user';
  action: AuditActivity['action'];
  subject_type: AuditActivity['subject']['type'];
  subject_id: string;
  correlation_id: string | null;
  details: Record<string, string> | null;
}

describeAuditActivityLogContract('platform activity log through the composition root', () => ({
  activityLog: auditActivityLogOf(platform),
  plantUser: async () => {
    const entity = await platform.provisionEntity({ name: 'Alcaldía' });
    if (!entity.ok) throw new Error(entity.error);
    const { entityId } = entity.value;
    const user = await platform.registerUser({
      entityId,
      displayName: 'Ana',
      issuer: 'https://idp.test/realms/control-interno',
      subject: newId(),
    });
    if (!user.ok) throw new Error(user.error);
    return { entityId, userId: user.value.userId };
  },
  entriesOf: async (entityId, subjectId) => {
    const { rows } = await owner.query<EntryRow>(
      `select * from activity_log_entries
        where entity_id = $1 and subject_id = $2`,
      [entityId, subjectId],
    );
    return rows.map((row): AuditActivity => ({
      id: row.id,
      entityId: row.entity_id,
      recordedBy: row.recorded_by,
      origin: row.origin,
      action: row.action,
      subject: { type: row.subject_type, id: row.subject_id },
      ...(row.correlation_id === null ? {} : { correlationId: row.correlation_id }),
      ...(row.details === null ? {} : { details: row.details }),
    }));
  },
}));
