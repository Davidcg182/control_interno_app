// Structurally equal to what each module publishes in its contracts, so platform never imports them.
export interface ModuleCatalog {
  readonly module: string;
  readonly capabilities: readonly string[];
  // Those that only count in the operators' internal entity (operator.ts).
  readonly operatorOnly?: readonly string[];
}

export const catalogedCapabilities = (catalogs: readonly ModuleCatalog[]): ReadonlySet<string> =>
  new Set(catalogs.flatMap((catalog) => catalog.capabilities));
