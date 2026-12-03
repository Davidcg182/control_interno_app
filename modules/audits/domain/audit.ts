import { err, ok, type Result } from '@app/kernel/result';

export const auditTypes = ['internal_control', 'quality', 'occupational_health_safety'] as const;
export type AuditType = (typeof auditTypes)[number];

export const auditTitleLength = { min: 3, max: 200 } as const;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AuditProps {
  id: string;
  entityId: string;
  title: string;
  type: AuditType;
}

export class Audit implements AuditProps {
  readonly id: string;
  readonly entityId: string;
  readonly title: string;
  readonly type: AuditType;

  private constructor(props: AuditProps) {
    this.id = props.id;
    this.entityId = props.entityId;
    this.title = props.title;
    this.type = props.type;
  }

  // The MVP only runs internal control audits, so the type is not an input.
  static create(props: {
    id: string;
    entityId: string;
    title: string;
  }): Result<Audit, 'invalid_title'> {
    for (const field of ['id', 'entityId'] as const) {
      if (!uuidPattern.test(props[field])) throw new TypeError(`Audit.${field} must be a UUID`);
    }
    const title = props.title.trim();
    if (title.length < auditTitleLength.min || title.length > auditTitleLength.max) {
      return err('invalid_title');
    }
    return ok(new Audit({ ...props, title, type: 'internal_control' }));
  }
}
