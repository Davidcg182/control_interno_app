export interface IdempotencyKeyProps {
  entityId: string;
  userId: string;
  key: string;
  operation: string;
  requestHash: string;
  resourceId: string;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const operationPattern = /^[a-z][a-z_]*:[a-z][a-z_]*:[a-z][a-z_]*$/;
const sha256HexPattern = /^[0-9a-f]{64}$/;

// The route validates the header first, so a malformed value here is a programming error.
function ensure(valid: boolean, field: string, rule: string): void {
  if (!valid) throw new TypeError(`IdempotencyKey.${field} ${rule}`);
}

// A retry of the same request gets back the resource id the first attempt reserved. Neither the
// response nor its hash is kept: the use case is repeated with that id.
// Why: docs/diseno/007-F0-07-auditoria-vacia.md.
export class IdempotencyKey implements IdempotencyKeyProps {
  readonly entityId: string;
  readonly userId: string;
  readonly key: string;
  readonly operation: string;
  readonly requestHash: string;
  readonly resourceId: string;

  private constructor(props: IdempotencyKeyProps) {
    this.entityId = props.entityId;
    this.userId = props.userId;
    this.key = props.key;
    this.operation = props.operation;
    this.requestHash = props.requestHash;
    this.resourceId = props.resourceId;
  }

  static claim(props: IdempotencyKeyProps): IdempotencyKey {
    for (const field of ['entityId', 'userId', 'key', 'resourceId'] as const) {
      ensure(uuidPattern.test(props[field]), field, 'must be a UUID');
    }
    ensure(operationPattern.test(props.operation), 'operation', 'must be a capability');
    ensure(sha256HexPattern.test(props.requestHash), 'requestHash', 'must be a SHA-256 in hex');
    return new IdempotencyKey(props);
  }

  matches(other: Pick<IdempotencyKeyProps, 'operation' | 'requestHash'>): boolean {
    return this.operation === other.operation && this.requestHash === other.requestHash;
  }
}
