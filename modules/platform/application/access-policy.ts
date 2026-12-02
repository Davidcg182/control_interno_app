import type { Actor } from './actor.ts';

export interface AccessSubject {
  readonly type: string;
  readonly attributes: Readonly<Record<string, unknown>>;
}

export interface AccessPolicy {
  can(actor: Actor, capability: string, subject?: AccessSubject): boolean;
}
