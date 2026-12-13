export interface Actor {
  readonly userId: string;
  readonly entityId: string;
  readonly displayName: string;
  readonly capabilities: readonly string[];
  readonly modules: readonly string[];
}
