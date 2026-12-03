// Same shape as the platform Actor, declared here because a module never imports another.
export interface AuditActor {
  readonly userId: string;
  readonly entityId: string;
  readonly capabilities: readonly string[];
  readonly modules: readonly string[];
}
