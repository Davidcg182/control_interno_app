import { ownerPool, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import type { RegulationsActivity } from '@app/regulations/application';
import { describeRegulationsActivityLogContract } from '@app/regulations/application/testing';
import { afterAll } from 'vitest';
import { composePlatform, noMail, regulationsActivityLogOf } from './composition-root.ts';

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
  action: RegulationsActivity['action'];
  subject_id: string;
  correlation_id: string | null;
}

describeRegulationsActivityLogContract(
  'platform activity log through the composition root',
  () => ({
    activityLog: regulationsActivityLogOf(platform),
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
    entriesOf: async (entityId, versionId) => {
      const { rows } = await owner.query<EntryRow>(
        `select * from activity_log_entries
          where entity_id = $1 and subject_type = 'corpus_version' and subject_id = $2`,
        [entityId, versionId],
      );
      return rows.map((row): RegulationsActivity => ({
        id: row.id,
        entityId: row.entity_id,
        recordedBy: row.recorded_by,
        origin: row.origin,
        action: row.action,
        subject: { type: 'corpus_version', id: row.subject_id },
        ...(row.correlation_id === null ? {} : { correlationId: row.correlation_id }),
      }));
    },
  }),
);
