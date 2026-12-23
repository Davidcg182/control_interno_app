import { newId } from '@app/kernel/id';
import {
  createInMemoryRegulations,
  describeRegulationsActivityLogContract,
} from './testing/index.ts';

describeRegulationsActivityLogContract('in-memory fake', () => {
  const regulations = createInMemoryRegulations();
  return {
    activityLog: regulations.deps.activityLog,
    plantUser: () => Promise.resolve(regulations.plantUser(newId())),
    entriesOf: (entityId, versionId) =>
      Promise.resolve(
        regulations.store.activityEntries.filter(
          (e) => e.entityId === entityId && e.subject.id === versionId,
        ),
      ),
  };
});
