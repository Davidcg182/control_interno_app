import { newId } from '@app/kernel/id';
import { operatorEntityId } from '../domain/operator.ts';
import { createFakePendingEntityRequests } from './testing/fake-pending-entity-requests.ts';
import { describePendingEntityRequestsContract } from './testing/pending-entity-requests-contract.ts';

describePendingEntityRequestsContract('in-memory fake', () => {
  const fake = createFakePendingEntityRequests();
  return {
    requests: fake.requests,
    operator: {
      userId: newId(),
      entityId: operatorEntityId,
      displayName: 'Operador',
      capabilities: [],
      modules: [],
    },
    plantEntity: (pending) => {
      const entityId = newId();
      for (let i = 0; i < pending; i++) fake.plant(entityId);
      return Promise.resolve(entityId);
    },
    pendingOf: (entityId) => Promise.resolve(fake.pendingOf(entityId)),
  };
});
