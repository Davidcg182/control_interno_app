import { describeAuditTeamDirectoryContract } from './testing/audit-team-directory-contract.ts';
import { createInMemoryAudits, plantAssistant, plantAuditor } from './testing/in-memory-audits.ts';

describeAuditTeamDirectoryContract('in-memory fake', () => {
  const audits = createInMemoryAudits();
  const named = (userId: string) => ({
    userId,
    displayName: audits.store.members.find((m) => m.userId === userId)?.displayName ?? '',
  });
  return {
    directory: audits.team,
    plant: () => {
      const editor = plantAuditor(audits);
      const { entityId } = editor;
      const reader = plantAssistant(audits, { entityId });
      const disabled = plantAuditor(audits, { entityId });
      audits.disableMember(disabled.userId);
      const stranger = plantAuditor(audits);
      return Promise.resolve({
        entityId,
        editor: named(editor.userId),
        reader: named(reader.userId),
        disabledUserId: disabled.userId,
        strangerUserId: stranger.userId,
      });
    },
  };
});
