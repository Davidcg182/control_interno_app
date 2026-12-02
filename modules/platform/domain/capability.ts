import { err, ok, type Result } from '@app/kernel/result';

const segment = /^[a-z][a-z0-9_]*$/;
// CASL reads these as wildcards: a stored capability must never grant everything.
const caslWildcards = new Set(['manage', 'all']);
const moduleAccess = 'access';

export class Capability {
  readonly module: string;
  readonly resource: string | undefined;
  readonly action: string;

  private constructor(module: string, resource: string | undefined, action: string) {
    this.module = module;
    this.resource = resource;
    this.action = action;
  }

  static parse(text: string): Result<Capability, 'malformed_capability'> {
    const parts = text.split(':');
    const wellFormed = parts.every((part) => segment.test(part) && !caslWildcards.has(part));
    if (!wellFormed) return err('malformed_capability');
    const [module, second, third] = parts;
    if (module === undefined || second === undefined) return err('malformed_capability');
    if (parts.length === 2 && second === moduleAccess) {
      return ok(new Capability(module, undefined, moduleAccess));
    }
    if (parts.length === 3 && third !== undefined) return ok(new Capability(module, second, third));
    return err('malformed_capability');
  }

  get isModuleAccess(): boolean {
    return this.resource === undefined;
  }

  toString(): string {
    return [this.module, this.resource, this.action].filter((p) => p !== undefined).join(':');
  }
}
