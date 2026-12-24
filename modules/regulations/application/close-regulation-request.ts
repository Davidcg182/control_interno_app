import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import {
  checkClosure,
  type ClosureError,
  type RequestClosure,
} from '../domain/regulation-request.ts';
import type { RegulationsActor } from './actor.ts';
import { decide } from './decide.ts';
import type { RegulationRequestRepository, RegulationsActivityLog } from './ports.ts';
import { recordActivity } from './record-activity.ts';

export interface CloseDeps {
  requests: RegulationRequestRepository;
  activityLog: RegulationsActivityLog;
  now: () => Date;
}

export type ClosedRequest = { requestId: string; status: RequestClosure['status'] };

// Shared by the head who cancels and the operator who answers. The entry goes to the entity of
// whoever acts, and only they complete it on a retry.
export async function closeRegulationRequest(
  deps: CloseDeps,
  input: {
    actor: RegulationsActor;
    entityId: string;
    requestId: string;
    status: RequestClosure['status'];
    response?: string;
    correlationId?: string | undefined;
  },
): Promise<Result<ClosedRequest, ClosureError | 'request_not_found'>> {
  const { actor, entityId, requestId, status, response } = input;
  const requested: RequestClosure = {
    status,
    closureId: newId(),
    closedBy: actor.userId,
    closedAt: deps.now().toISOString(),
    ...(response === undefined ? {} : { response }),
  };
  const decided = await decide<
    { status: 'new' | 'repeated'; closure: RequestClosure },
    ClosureError | 'request_not_found'
  >(
    async () => {
      const request = await deps.requests.find(entityId, requestId);
      return request ? checkClosure(request, requested) : err('request_not_found');
    },
    ({ closure }) => deps.requests.close(entityId, requestId, closure),
  );
  if (!decided.ok) return decided;
  const { closure } = decided.value;
  if (closure.closedBy === actor.userId) {
    await recordActivity(deps.activityLog, actor, {
      id: closure.closureId,
      action: `regulations:request:${closure.status}`,
      subject: { type: 'regulation_request', id: requestId },
      correlationId: input.correlationId,
    });
  }
  return ok({ requestId, status: closure.status });
}
