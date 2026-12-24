import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import type { RegulationsActivity, RegulationsActivityLog } from '../ports.ts';

export interface RegulationsActivityLogContractSetup {
  activityLog: RegulationsActivityLog;
  plantUser: () => Promise<{ entityId: string; userId: string }>;
  entriesOf: (
    entityId: string,
    subject: RegulationsActivity['subject'],
  ) => Promise<RegulationsActivity[]>;
}

// Consumer side of the platform activity log: runs against the fake and against the adapter the
// composition root wires, so both keep the promises the corpus use cases rely on.
export function describeRegulationsActivityLogContract(
  name: string,
  setup: () => RegulationsActivityLogContractSetup | Promise<RegulationsActivityLogContractSetup>,
): void {
  const createdBy = (user: { entityId: string; userId: string }): RegulationsActivity => {
    const versionId = newId();
    return {
      id: versionId,
      entityId: user.entityId,
      recordedBy: user.userId,
      origin: 'user',
      action: 'regulations:version:approved',
      subject: { type: 'corpus_version', id: versionId },
      correlationId: 'req-0123456789',
    };
  };

  describe(`RegulationsActivityLog contract (${name})`, () => {
    it('stores the entry with all its fields', async () => {
      const { activityLog, plantUser, entriesOf } = await setup();
      const entry = createdBy(await plantUser());

      await activityLog.record(entry);

      expect(await entriesOf(entry.entityId, entry.subject)).toEqual([entry]);
    });

    it.each([
      ['regulations:document:registered', 'entity_document_version'],
      ['regulations:document:retired', 'entity_document_retirement'],
      ['regulations:document:annulled', 'entity_document_version'],
      ['regulations:document:annulled', 'entity_document_retirement'],
    ] as const)('stores %s of an %s (F0-21)', async (action, type) => {
      const { activityLog, plantUser, entriesOf } = await setup();
      const entry = { ...createdBy(await plantUser()), action, subject: { type, id: newId() } };

      await activityLog.record(entry);

      expect(await entriesOf(entry.entityId, entry.subject)).toEqual([entry]);
    });

    it('keeps a single entry when the same id is recorded twice', async () => {
      const { activityLog, plantUser, entriesOf } = await setup();
      const entry = createdBy(await plantUser());

      await activityLog.record(entry);
      await activityLog.record(entry);

      expect(await entriesOf(entry.entityId, entry.subject)).toHaveLength(1);
    });

    it('rejects an entry recorded by a user of another entity', async () => {
      const { activityLog, plantUser, entriesOf } = await setup();
      const ana = await plantUser();
      const bea = await plantUser();
      const entry = createdBy({ entityId: ana.entityId, userId: bea.userId });

      await expect(activityLog.record(entry)).rejects.toThrow();
      expect(await entriesOf(ana.entityId, entry.subject)).toEqual([]);
    });
  });
}
