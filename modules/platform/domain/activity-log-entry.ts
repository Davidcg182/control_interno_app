export const activityOrigins = ['user', 'ai', 'auditee'] as const;
export type ActivityOrigin = (typeof activityOrigins)[number];

export interface ActivitySubject {
  type: string;
  id: string;
}

export interface ActivityLogEntryProps {
  id: string;
  entityId: string;
  recordedBy: string;
  origin: ActivityOrigin;
  action: string;
  subject?: ActivitySubject;
  correlationId?: string;
  // Identifiers only: names and free text never reach the log.
  details?: Readonly<Record<string, string>>;
}

// occurredAt is stamped by the store (the database clock), never by the caller.
export type RecordedActivity = ActivityLogEntryProps & { occurredAt: Date };

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const actionPattern = /^[a-z][a-z_]*:[a-z][a-z_]*:[a-z][a-z_]*$/;
const subjectTypePattern = /^[a-z][a-z_]*$/;
// The same shape the API accepts for x-correlation-id.
const correlationIdPattern = /^[A-Za-z0-9-]{8,64}$/;

// Arguments come from code, never from a user: a bad one is a programming error. The message names
// the field and never echoes the value, which could carry personal data into the logs.
function ensure(valid: boolean, field: string, rule: string): void {
  if (!valid) throw new TypeError(`ActivityLogEntry.${field} ${rule}`);
}

export class ActivityLogEntry implements ActivityLogEntryProps {
  readonly id: string;
  readonly entityId: string;
  readonly recordedBy: string;
  readonly origin: ActivityOrigin;
  readonly action: string;
  // declare: an absent optional field must not exist as an own property set to undefined.
  declare readonly subject?: ActivitySubject;
  declare readonly correlationId?: string;
  declare readonly details?: Readonly<Record<string, string>>;

  private constructor(props: ActivityLogEntryProps) {
    this.id = props.id;
    this.entityId = props.entityId;
    this.recordedBy = props.recordedBy;
    this.origin = props.origin;
    this.action = props.action;
    if (props.subject !== undefined) this.subject = { ...props.subject };
    if (props.correlationId !== undefined) this.correlationId = props.correlationId;
    if (props.details !== undefined) this.details = { ...props.details };
  }

  static record(props: ActivityLogEntryProps): ActivityLogEntry {
    for (const field of ['id', 'entityId', 'recordedBy'] as const) {
      ensure(uuidPattern.test(props[field]), field, 'must be a UUID');
    }
    ensure(
      activityOrigins.includes(props.origin),
      'origin',
      `must be one of ${activityOrigins.join(', ')}`,
    );
    ensure(actionPattern.test(props.action), 'action', 'must be <module>:<resource>:<event>');
    if (props.subject !== undefined) {
      ensure(subjectTypePattern.test(props.subject.type), 'subject.type', 'must be lowercase');
      ensure(uuidPattern.test(props.subject.id), 'subject.id', 'must be a UUID');
    }
    if (props.correlationId !== undefined) {
      ensure(correlationIdPattern.test(props.correlationId), 'correlationId', 'is malformed');
    }
    for (const [key, value] of Object.entries(props.details ?? {})) {
      ensure(uuidPattern.test(value), `details.${key}`, 'must be a UUID');
    }
    return new ActivityLogEntry(props);
  }

  toProps(): ActivityLogEntryProps {
    const { id, entityId, recordedBy, origin, action, subject, correlationId, details } = this;
    return {
      id,
      entityId,
      recordedBy,
      origin,
      action,
      ...(subject === undefined ? {} : { subject: { ...subject } }),
      ...(correlationId === undefined ? {} : { correlationId }),
      ...(details === undefined ? {} : { details: { ...details } }),
    };
  }
}
