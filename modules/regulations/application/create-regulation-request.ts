import { err, ok, type Result } from '@app/kernel/result';
import {
  newRegulationRequest,
  type NewRequestError,
  type RequestSubject,
} from '../domain/regulation-request.ts';
import type { RegulationsActor } from './actor.ts';
import type {
  CorpusRepository,
  RegulationRequestRepository,
  RegulationsAccessPolicy,
  RegulationsActivityLog,
} from './ports.ts';
import { recordActivity } from './record-activity.ts';

export type RequestedChange =
  | { kind: 'include'; norm: string; articlePrefixes?: readonly string[] | undefined }
  | { kind: 'change'; code: string; articlePrefixes?: readonly string[] | undefined }
  | { kind: 'remove'; code: string };

export interface CreateRegulationRequestInput {
  actor: RegulationsActor;
  // Also the id of its activity entry.
  requestId: string;
  requested: RequestedChange;
  reason: string;
  correlationId?: string;
}

interface CreateDeps {
  corpus: CorpusRepository;
  requests: RegulationRequestRepository;
  activityLog: RegulationsActivityLog;
  policy: RegulationsAccessPolicy;
  now: () => Date;
  today: () => string;
}

// The head of control asks and the operator decides: a request changes no norm by itself.
export async function createRegulationRequest(
  deps: CreateDeps,
  input: CreateRegulationRequestInput,
): Promise<
  Result<{ requestId: string }, NewRequestError | 'forbidden' | 'regulation_not_in_force'>
> {
  const { actor, requestId, correlationId } = input;
  if (!deps.policy.can(actor, 'regulations:request:create')) return err('forbidden');
  // Before looking at the norms: a retry must not fail because one was retired in between.
  if (!(await deps.requests.find(actor.entityId, requestId))) {
    const subject = await subjectOf(deps, input.requested);
    if (!subject) return err('regulation_not_in_force');
    const request = newRegulationRequest(subject, {
      id: requestId,
      entityId: actor.entityId,
      reason: input.reason,
      requestedBy: actor.userId,
      requestedAt: deps.now().toISOString(),
    });
    if (!request.ok) return request;
    await deps.requests.save(request.value);
  }
  await recordActivity(deps.activityLog, actor, {
    id: requestId,
    action: 'regulations:request:created',
    subject: { type: 'regulation_request', id: requestId },
    correlationId,
  });
  return ok({ requestId });
}

async function subjectOf(
  deps: Pick<CreateDeps, 'corpus' | 'today'>,
  requested: RequestedChange,
): Promise<RequestSubject | null> {
  if (requested.kind === 'include') {
    const { kind, norm, articlePrefixes = [] } = requested;
    return { kind, norm, articlePrefixes };
  }
  const inForce = await deps.corpus.listEffectiveSources({ asOf: deps.today() });
  const source = inForce.find((s) => s.code === requested.code);
  if (!source) return null;
  return requested.kind === 'remove'
    ? { kind: 'remove', source }
    : { kind: 'change', source, articlePrefixes: requested.articlePrefixes ?? [] };
}
