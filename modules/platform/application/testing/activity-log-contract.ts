import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { ActivityLogEntry } from '../../domain/activity-log-entry.ts';
import type { ActivityLog } from '../ports.ts';

export interface ActivityLogContractSetup {
  activityLog: ActivityLog;
  plantUser: () => Promise<{ entityId: string; userId: string }>;
}

// Runs against the in-memory fake and against the Drizzle adapter: both must behave the same.
export function describeActivityLogContract(
  name: string,
  setup: () => ActivityLogContractSetup | Promise<ActivityLogContractSetup>,
): void {
  const entryOf = (
    user: { entityId: string; userId: string },
    subjectId: string,
    action = 'platform:session:started',
  ) =>
    ActivityLogEntry.record({
      id: newId(),
      entityId: user.entityId,
      recordedBy: user.userId,
      origin: 'user',
      action,
      subject: { type: 'session', id: subjectId },
      correlationId: 'req-0123456789',
    });

  describe(`ActivityLog contract (${name})`, () => {
    it('stores an entry with all its fields and reads it by subject with occurredAt', async () => {
      const { activityLog, plantUser } = await setup();
      const ana = await plantUser();
      const subjectId = newId();
      const entry = entryOf(ana, subjectId);

      await activityLog.record(entry);

      const found = await activityLog.listBySubject(ana.entityId, {
        type: 'session',
        id: subjectId,
      });
      expect(found).toEqual([{ ...entry.toProps(), occurredAt: expect.any(Date) as Date }]);
    });

    it('brings the details back as they were recorded', async () => {
      const { activityLog, plantUser } = await setup();
      const ana = await plantUser();
      const subjectId = newId();
      const details = { previousLeadUserId: newId(), leadUserId: newId() };
      const entry = ActivityLogEntry.record({
        ...entryOf(ana, subjectId).toProps(),
        details,
      });

      await activityLog.record(entry);

      const [found] = await activityLog.listBySubject(ana.entityId, {
        type: 'session',
        id: subjectId,
      });
      expect(found?.details).toEqual(details);
    });

    it('keeps a single entry when the same id is recorded twice', async () => {
      const { activityLog, plantUser } = await setup();
      const ana = await plantUser();
      const subjectId = newId();
      const entry = entryOf(ana, subjectId);

      await activityLog.record(entry);
      await activityLog.record(entry);

      const found = await activityLog.listBySubject(ana.entityId, {
        type: 'session',
        id: subjectId,
      });
      expect(found).toHaveLength(1);
    });

    it('lists in the order the entries were recorded', async () => {
      const { activityLog, plantUser } = await setup();
      const ana = await plantUser();
      const subjectId = newId();
      const started = entryOf(ana, subjectId, 'platform:session:started');
      const ended = entryOf(ana, subjectId, 'platform:session:ended');

      await activityLog.record(started);
      await activityLog.record(ended);

      const found = await activityLog.listBySubject(ana.entityId, {
        type: 'session',
        id: subjectId,
      });
      expect(found.map((e) => e.action)).toEqual([
        'platform:session:started',
        'platform:session:ended',
      ]);
    });

    it('shows nothing of the entity A when listing from the entity B', async () => {
      const { activityLog, plantUser } = await setup();
      const ana = await plantUser();
      const bea = await plantUser();
      const subjectId = newId();
      await activityLog.record(entryOf(ana, subjectId));

      const found = await activityLog.listBySubject(bea.entityId, {
        type: 'session',
        id: subjectId,
      });
      expect(found).toEqual([]);
    });

    it.each([
      ['a user of another entity', (bea: { userId: string }) => bea.userId],
      ['an unknown user', () => newId()],
    ])('rejects an entry recorded by %s', async (_case, recordedBy) => {
      const { activityLog, plantUser } = await setup();
      const ana = await plantUser();
      const bea = await plantUser();
      const subjectId = newId();

      await expect(
        activityLog.record(entryOf({ entityId: ana.entityId, userId: recordedBy(bea) }, subjectId)),
      ).rejects.toThrow();

      const found = await activityLog.listBySubject(ana.entityId, {
        type: 'session',
        id: subjectId,
      });
      expect(found).toEqual([]);
    });
  });
}
