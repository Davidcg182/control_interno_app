import { describeAuditTeamDirectoryContract } from '@app/audits/application/testing';
import { runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { afterAll } from 'vitest';
import { auditTeamDirectoryOf, composePlatform, noMail } from './composition-root.ts';

const { db, close } = runtimeDatabase();
const platform = composePlatform(db, noMail);

afterAll(async () => {
  await close();
});

async function plantEntity() {
  const entity = await platform.provisionEntity({ name: 'Alcaldía' });
  if (!entity.ok) throw new Error(entity.error);
  return entity.value.entityId;
}

async function plantUser(entityId: string, roleName: string) {
  const roleId = await platform.roleIdByName({ entityId, name: roleName });
  if (!roleId) throw new Error(`no role ${roleName}`);
  const displayName = `${roleName} ${newId()}`;
  const user = await platform.registerUser({
    entityId,
    displayName,
    issuer: 'https://idp.test',
    subject: newId(),
    roleId,
  });
  if (!user.ok) throw new Error(user.error);
  return { userId: user.value.userId, displayName };
}

describeAuditTeamDirectoryContract('composition root adapter', () => ({
  directory: auditTeamDirectoryOf(platform),
  plant: async () => {
    const entityId = await plantEntity();
    const editor = await plantUser(entityId, 'Auditor');
    const reader = await plantUser(entityId, 'Auxiliar');
    const disabled = await plantUser(entityId, 'Auditor');
    await platform.disableUser({ entityId, userId: disabled.userId });
    const stranger = await plantUser(await plantEntity(), 'Auditor');
    return {
      entityId,
      editor,
      reader,
      disabledUserId: disabled.userId,
      strangerUserId: stranger.userId,
    };
  },
}));
