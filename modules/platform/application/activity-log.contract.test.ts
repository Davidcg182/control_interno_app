import { describeActivityLogContract } from './testing/activity-log-contract.ts';
import { createInMemoryPlatform } from './testing/in-memory-platform.ts';
import { plantActiveUser } from './testing/sessions.ts';

describeActivityLogContract('in-memory fake', () => {
  const platform = createInMemoryPlatform();
  let entities = 0;
  return {
    activityLog: platform.activityLog,
    plantUser: async () => {
      entities += 1;
      const { entityId, userId } = await plantActiveUser(
        platform,
        `E${String(entities)}`,
        `sub-${String(entities)}`,
      );
      return { entityId, userId };
    },
  };
});
