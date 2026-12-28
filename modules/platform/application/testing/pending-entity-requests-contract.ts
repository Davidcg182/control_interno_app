import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import type { Actor } from '../actor.ts';
import type { PendingEntityRequests } from '../ports.ts';

export interface PendingEntityRequestsContractSetup {
  requests: PendingEntityRequests;
  operator: Actor;
  // A new entity with that many pending requests.
  plantEntity: (pending: number) => Promise<string>;
  pendingOf: (entityId: string) => Promise<number>;
}

// Consumer side of the module that owns the requests: runs against the fake and against the
// adapter the composition root wires, so both keep the promises setEntityStatus relies on.
export function describePendingEntityRequestsContract(
  name: string,
  setup: () => PendingEntityRequestsContractSetup | Promise<PendingEntityRequestsContractSetup>,
): void {
  describe(`PendingEntityRequests contract (${name})`, () => {
    it('leaves none pending in the entity and does not touch another one', async () => {
      const { requests, operator, plantEntity, pendingOf } = await setup();
      const entityId = await plantEntity(2);
      const other = await plantEntity(1);

      await requests.cancelAll({ actor: operator, entityId, closureId: newId() });

      expect(await pendingOf(entityId)).toBe(0);
      expect(await pendingOf(other)).toBe(1);
    });

    it('may be repeated, also where nothing is pending', async () => {
      const { requests, operator, plantEntity, pendingOf } = await setup();
      const entityId = await plantEntity(1);
      const input = { actor: operator, entityId, closureId: newId() };

      await requests.cancelAll(input);
      await requests.cancelAll(input);

      expect(await pendingOf(entityId)).toBe(0);
    });
  });
}
