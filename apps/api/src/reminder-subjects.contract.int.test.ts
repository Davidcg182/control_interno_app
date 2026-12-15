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

async function plantAuditor(entityId?: string): Promise<Actor> {
  const inEntity = entityId ?? (await newEntity());
  const user = await platform.registerUser({
    entityId: inEntity,
    displayName: 'Ana',
    issuer: 'https://idp.test/realms/control-interno',
    subject: newId(),
  });
  if (!user.ok) throw new Error(user.error);
  return {
    entityId: inEntity,
    userId: user.value.userId,
    capabilities: defaultRoles.find((role) => role.name === 'Auditor')?.capabilities ?? [],
    displayName: 'Auditor',
    modules: ['audits'],
  };
}

describeReminderSubjectsContract('audits through the composition root', () => ({
  subjects: reminderSubjectsOf(audits),
  plantAuditor,
  plantAudit: async (lead, title) => {
    const created = await audits.createAudit({ actor: lead, auditId: newId(), title });
    if (!created.ok) throw new Error(created.error);
    return { type: 'audit', id: created.value.id };
  },
}));
