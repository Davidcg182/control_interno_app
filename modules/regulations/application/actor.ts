// Same shape as the platform Actor, declared here because a module never imports another.
export interface RegulationsActor {
  readonly userId: string;
  readonly entityId: string;
  readonly displayName: string;
  readonly capabilities: readonly string[];
  readonly modules: readonly string[];
}
