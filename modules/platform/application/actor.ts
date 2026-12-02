export interface Actor {
  readonly userId: string;
  readonly entityId: string;
  readonly capabilities: readonly string[];
  readonly modules: readonly string[];
}
