import { err, ok, type Result } from '@app/kernel/result';
import { Capability } from './capability.ts';
import { catalogedCapabilities, type ModuleCatalog } from './module-catalog.ts';

export type RoleError = 'empty_name' | 'malformed_capability' | 'unknown_capability';

export class Role {
  readonly id: string;
  readonly entityId: string;
  readonly name: string;
  readonly capabilities: readonly Capability[];

  private constructor(id: string, entityId: string, name: string, capabilities: Capability[]) {
    this.id = id;
    this.entityId = entityId;
    this.name = name;
    this.capabilities = capabilities;
  }

  static create(
    input: { id: string; entityId: string; name: string; capabilities: readonly string[] },
    catalogs: readonly ModuleCatalog[],
  ): Result<Role, RoleError> {
    const name = input.name.trim();
    if (name === '') return err('empty_name');
    const known = catalogedCapabilities(catalogs);
    const capabilities: Capability[] = [];
    for (const text of new Set(input.capabilities)) {
      const parsed = Capability.parse(text);
      if (!parsed.ok) return parsed;
      if (!known.has(text)) return err('unknown_capability');
      capabilities.push(parsed.value);
    }
    return ok(new Role(input.id, input.entityId, name, capabilities));
  }
}
