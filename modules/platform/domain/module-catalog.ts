// Structurally equal to what each module publishes in its contracts, so platform never imports them.
export interface ModuleCatalog {
  readonly module: string;
  readonly capabilities: readonly string[];
}

export const catalogedCapabilities = (catalogs: readonly ModuleCatalog[]): ReadonlySet<string> =>
  new Set(catalogs.flatMap((catalog) => catalog.capabilities));
