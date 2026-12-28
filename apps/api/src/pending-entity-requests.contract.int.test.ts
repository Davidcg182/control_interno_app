import { runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { operatorEntityId } from '@app/platform/application';
import { describePendingEntityRequestsContract } from '@app/platform/application/testing';
import { afterAll } from 'vitest';
import {
  composePlatform,
  composeRegulationRequests,
  defaultRoles,
  noMail,
  operatorRole,
  pendingEntityRequestsOf,
} from './composition-root.ts';

const { db, close } = runtimeDatabase();
const platform = composePlatform(db, noMail);
const regulations = composeRegulationRequests(db, platform);

afterAll(close);

async function plantHead() {
  const entity = await platform.provisionEntity({ name: 'Alcaldía' });
  if (!entity.ok) throw new Error(entity.error);
  const { entityId } = entity.value;
  const user = await platform.registerUser({
    entityId,
    displayName: 'Jefa',
    issuer: 'https://idp.test/realms/control-interno',
    subject: newId(),
  });
  if (!user.ok) throw new Error(user.error);
  const capabilities = defaultRoles.find((role) => role.name === 'Jefe de Control')?.capabilities;
  return {
    entityId,
    userId: user.value.userId,
    displayName: 'Jefa',
    capabilities: capabilities ?? [],
    modules: ['regulations'],
  };
}

const heads = new Map<string, Awaited<ReturnType<typeof plantHead>>>();

describePendingEntityRequestsContract('regulations through the composition root', () => ({
  requests: pendingEntityRequestsOf(regulations),
  operator: {
    entityId: operatorEntityId,
    userId: newId(),
    displayName: 'Operador',
    capabilities: operatorRole.capabilities,
    modules: ['operator', 'regulations'],
  },
  plantEntity: async (pending) => {
    const head = await plantHead();
    heads.set(head.entityId, head);
    for (let i = 0; i < pending; i++) {
      const created = await regulations.createRegulationRequest({
        actor: head,
        requestId: newId(),
        requested: { kind: 'include', norm: 'Ley 909 de 2004' },
        reason: 'Auditoría de Talento Humano',
      });
      if (!created.ok) throw new Error(created.error);
    }
    return head.entityId;
  },
  pendingOf: async (entityId) => {
    const actor = heads.get(entityId);
    if (!actor) throw new Error('unknown entity');
    const listed = await regulations.listRegulationRequests({ actor });
    if (!listed.ok) throw new Error(listed.error);
    return listed.value.filter((request) => request.status === 'pending').length;
  },
}));
