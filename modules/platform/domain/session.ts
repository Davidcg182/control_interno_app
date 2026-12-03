const minute = 60_000;

export interface SessionPolicy {
  readonly idleTimeoutMs: number;
  readonly absoluteTimeoutMs: number;
  readonly touchIntervalMs: number;
}

// A working day at most; activity is written at most every 5 minutes so that requests do not
// each wake the database. Why: docs/diseno/004-F0-05-api-identidad-sesion.md.
export const sessionPolicy: SessionPolicy = {
  idleTimeoutMs: 30 * minute,
  absoluteTimeoutMs: 8 * 60 * minute,
  touchIntervalMs: 5 * minute,
};

// 32 random bytes in base64url, as the store issues them.
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

export const isWellFormedSessionToken = (token: string): boolean => tokenPattern.test(token);

export interface SessionProps {
  id: string;
  entityId: string;
  userId: string;
  issuer: string;
  subject: string;
  createdAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
}

export class Session {
  readonly id: string;
  readonly entityId: string;
  readonly userId: string;
  readonly issuer: string;
  readonly subject: string;
  readonly createdAt: Date;
  readonly lastSeenAt: Date;
  readonly expiresAt: Date;

  private constructor(props: SessionProps) {
    this.id = props.id;
    this.entityId = props.entityId;
    this.userId = props.userId;
    this.issuer = props.issuer;
    this.subject = props.subject;
    this.createdAt = props.createdAt;
    this.lastSeenAt = props.lastSeenAt;
    this.expiresAt = props.expiresAt;
  }

  static start(
    input: Omit<SessionProps, 'createdAt' | 'lastSeenAt' | 'expiresAt'>,
    now: Date,
  ): Session {
    const expiresAt = new Date(now.getTime() + sessionPolicy.absoluteTimeoutMs);
    return new Session({ ...input, createdAt: now, lastSeenAt: now, expiresAt });
  }

  static restore(props: SessionProps): Session {
    return new Session(props);
  }

  isExpired(now: Date): boolean {
    const idleFor = now.getTime() - this.lastSeenAt.getTime();
    return idleFor >= sessionPolicy.idleTimeoutMs || now >= this.expiresAt;
  }

  needsTouch(now: Date): boolean {
    return now.getTime() - this.lastSeenAt.getTime() >= sessionPolicy.touchIntervalMs;
  }

  touchedAt(now: Date): Session {
    return new Session({ ...this.props(), lastSeenAt: now });
  }

  private props(): SessionProps {
    const { id, entityId, userId, issuer, subject, createdAt, lastSeenAt, expiresAt } = this;
    return { id, entityId, userId, issuer, subject, createdAt, lastSeenAt, expiresAt };
  }
}
