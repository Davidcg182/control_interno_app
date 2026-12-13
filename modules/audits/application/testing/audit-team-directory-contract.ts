import { describe, expect, it } from 'vitest';
import type { AuditTeamDirectory } from '../ports.ts';

// An entity with a user who may edit, one who only reads and one disabled, plus another entity.
export interface AuditTeamDirectoryFixture {
  entityId: string;
  editor: { userId: string; displayName: string };
  reader: { userId: string; displayName: string };
  disabledUserId: string;
  strangerUserId: string;
}

export interface AuditTeamDirectoryContractSetup {
  directory: AuditTeamDirectory;
  plant: () => Promise<AuditTeamDirectoryFixture>;
}

// Consumer side of the platform team: runs against the fake and against the adapter the
// composition root wires, so both keep the promises the participant use cases rely on.
export function describeAuditTeamDirectoryContract(
  name: string,
  setup: () => AuditTeamDirectoryContractSetup | Promise<AuditTeamDirectoryContractSetup>,
): void {
  describe(`AuditTeamDirectory contract (${name})`, () => {
    it('lists the active users of the entity as plain people who can or cannot edit', async () => {
      const { directory, plant } = await setup();
      const { entityId, editor, reader } = await plant();

      const members = await directory.listActive(entityId);

      expect(members).toHaveLength(2);
      expect(members).toEqual(
        expect.arrayContaining([
          { ...editor, canEdit: true },
          { ...reader, canEdit: false },
        ]),
      );
    });

    it('leaves out disabled users and users of other entities', async () => {
      const { directory, plant } = await setup();
      const { entityId, disabledUserId, strangerUserId } = await plant();

      const ids = (await directory.listActive(entityId)).map((member) => member.userId);

      expect(ids).not.toContain(disabledUserId);
      expect(ids).not.toContain(strangerUserId);
    });
  });
}
