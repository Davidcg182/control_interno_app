import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import { type RecordActivityInput, recordActivity } from './record-activity.ts';
import { createInMemoryPlatform } from './testing/in-memory-platform.ts';
import { fakeClock, plantActiveUser } from './testing/sessions.ts';

describe('recordActivity', () => {
  const setup = async () => {
    const clock = fakeClock();
    const platform = createInMemoryPlatform({ now: clock.now });
    const ana = await plantActiveUser(platform, 'A', 'sub-ana');
    const input: RecordActivityInput = {
      id: newId(),
      entityId: ana.entityId,
      recordedBy: ana.userId,
      origin: 'user',
      action: 'platform:session:started',
      subject: { type: 'session', id: newId() },
      correlationId: 'req-0123456789',
    };
    const record = (overrides: Partial<Record<keyof RecordActivityInput, unknown>> = {}) =>
      recordActivity({ activityLog: platform.activityLog }, {
        ...input,
        ...overrides,
      } as RecordActivityInput);
    return { platform, clock, input, record };
  };

  it('stores the entry with all its fields and the time of the log', async () => {
    const { platform, clock, input, record } = await setup();

    await record();

    expect(platform.store.activityEntries).toEqual([{ ...input, occurredAt: clock.now() }]);
  });

  it('stores the details of the entry, apart from the object it was given', async () => {
    const { platform, record } = await setup();
    const leadUserId = newId();
    const details = { leadUserId };

    await record({ details });
    details.leadUserId = newId();

    expect(platform.store.activityEntries[0]?.details).toEqual({ leadUserId });
  });

  it.each(['Ana Pérez', 'ana@example.org', ''])(
    'rejects the detail %j, which is not a UUID, without echoing it',
    async (value) => {
      const { platform, record } = await setup();

      const attempt = record({ details: { leadUserId: value } });

      await expect(attempt).rejects.toThrow('ActivityLogEntry.details.leadUserId must be a UUID');
      expect(platform.store.activityEntries).toEqual([]);
    },
  );

  it('stores an entry without subject or correlation id', async () => {
    const { platform, record } = await setup();

    await record({ subject: undefined, correlationId: undefined });

    expect(platform.store.activityEntries).toHaveLength(1);
    expect(platform.store.activityEntries[0]).not.toHaveProperty('subject');
    expect(platform.store.activityEntries[0]).not.toHaveProperty('details');
  });

  it('keeps a single entry when the same id is recorded twice', async () => {
    const { platform, record } = await setup();

    await record();
    await record();

    expect(platform.store.activityEntries).toHaveLength(1);
  });

  it.each([
    ['action', 'session started'],
    ['action', 'Platform:Session:Started'],
    ['action', 'platform:session'],
    ['action', 'platform:session:started:twice'],
    ['origin', 'robot'],
    ['id', 'not-a-uuid'],
    ['entityId', '42'],
    ['recordedBy', 'ana@example.org'],
    ['subject.type', 'Session'],
    ['subject.id', 'session-1'],
    ['correlationId', 'bad id; drop table'],
  ])('throws a TypeError naming %s, not its value %j, and stores nothing', async (field, value) => {
    const { platform, input, record } = await setup();
    const overrides = field.startsWith('subject.')
      ? { subject: { ...input.subject, [field.slice('subject.'.length)]: value } }
      : { [field]: value };

    const attempt = record(overrides);

    await expect(attempt).rejects.toThrow(TypeError);
    await expect(attempt).rejects.toThrow(field);
    await attempt.catch((error: unknown) => {
      expect(String(error)).not.toContain(value);
    });
    expect(platform.store.activityEntries).toEqual([]);
  });
});
