import { runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import type { Actor } from '@app/platform/application';
import { describeReminderSubjectsContract } from '@app/platform/application/testing';
import { afterAll } from 'vitest';
import {
  auditRegulationsOf,
  composeAudits,
  composePlatform,
  defaultRoles,
  reminderSubjectsOf,
  composeRegulationSearch,
  noEmbeddingModel,
  noMail,
} from './composition-root.ts';

const { db, close } = runtimeDatabase();
const platform = composePlatform(db, noMail);
const audits = composeAudits(
  db,
  platform,
  auditRegulationsOf(composeRegulationSearch(db, noEmbeddingModel)),
);

afterAll(async () => {
  await close();
});

async function newEntity() {
  const entity = await platform.provisionEntity({ name: 'Alcaldía' });
  if (!entity.ok) throw new Error(entity.error);
  return entity.value.entityId;
}

async function plantMember(entityId: string, role: string): Promise<Actor> {
  const roleId = await platform.roleIdByName({ entityId, name: role });
  if (!roleId) throw new Error(`${role} role missing`);
  const user = await platform.registerUser({
    entityId,
    displayName: role,
    issuer: 'https://idp.test/realms/control-interno',
    subject: newId(),
    roleId,
  });
  if (!user.ok) throw new Error(user.error);
  return {
    entityId,
    userId: user.value.userId,
    capabilities: defaultRoles.find((template) => template.name === role)?.capabilities ?? [],
    displayName: role,
    modules: ['audits'],
  };
}

const plantAuditor = async (entityId?: string) =>
  plantMember(entityId ?? (await newEntity()), 'Auditor');

describeReminderSubjectsContract('audits through the composition root', () => ({
  subjects: reminderSubjectsOf(audits),
  plantAuditor,
  plantAudit: async (lead, title) => {
    const head = await plantMember(lead.entityId, 'Jefe de Control');
    const created = await audits.createAudit({
      actor: head,
      auditId: newId(),
      title,
      leadUserId: lead.userId,
    });
    if (!created.ok) throw new Error(created.error);
    return { type: 'audit', id: created.value.id };
  },
}));
