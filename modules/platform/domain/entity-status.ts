export const entityStatuses = ['active', 'deactivated'] as const;
export type EntityStatus = (typeof entityStatuses)[number];

export interface EntityStatusChange {
  // Also the id of its activity entry and of the closure of the requests it cancels, so a retry
  // completes what the first attempt left out and never repeats it.
  readonly id: string;
  readonly entityId: string;
  readonly status: EntityStatus;
  // Only the operators read it.
  readonly note: string | null;
  readonly changedByUserId: string;
  readonly changedAt: Date;
}
