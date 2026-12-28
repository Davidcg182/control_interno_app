import type { PendingEntityRequests } from '../ports.ts';

interface StoredRequest {
  entityId: string;
  closureId: string | null;
}

// Plays the module that owns the requests; control.failing makes the next calls reject.
export function createFakePendingEntityRequests() {
  const store: StoredRequest[] = [];
  const control = { failing: false };
  const requests: PendingEntityRequests = {
    cancelAll: ({ entityId, closureId }) => {
      if (control.failing) return Promise.reject(new Error('requests unavailable'));
      for (const request of store) {
        if (request.entityId === entityId) request.closureId ??= closureId;
      }
      return Promise.resolve();
    },
  };
  return {
    requests,
    store,
    control,
    plant: (entityId: string) => {
      store.push({ entityId, closureId: null });
    },
    pendingOf: (entityId: string) =>
      store.filter((r) => r.entityId === entityId && r.closureId === null).length,
  };
}
