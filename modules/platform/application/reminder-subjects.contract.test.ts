import { newId } from '@app/kernel/id';
import { auditorActor, createFakeReminderSubjects } from './testing/fake-reminder-subjects.ts';
import { describeReminderSubjectsContract } from './testing/reminder-subjects-contract.ts';

describeReminderSubjectsContract('in-memory fake', () => {
  const fake = createFakeReminderSubjects();
  return {
    subjects: fake.subjects,
    plantAuditor: (entityId = newId()) =>
      Promise.resolve(auditorActor({ entityId, userId: newId() })),
    plantAudit: (lead, title) => Promise.resolve(fake.plantAudit(lead, title)),
  };
});
