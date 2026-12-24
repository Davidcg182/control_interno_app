import { err, type Result } from '@app/kernel/result';
import type { ClosureError } from '../domain/regulation-request.ts';
import type { RegulationsActor } from './actor.ts';
import {
  type CloseDeps,
  type ClosedRequest,
  closeRegulationRequest,
} from './close-regulation-request.ts';
import type { RegulationsAccessPolicy } from './ports.ts';

// The operator answers the request of any entity. Answering does not touch the norm: loading,
// approving or retiring it are decisions of their own.
export async function resolveRegulationRequest(
  deps: CloseDeps & { policy: RegulationsAccessPolicy },
  input: {
    actor: RegulationsActor;
    entityId: string;
    requestId: string;
    outcome: 'fulfilled' | 'rejected';
    response: string;
    correlationId?: string;
  },
): Promise<Result<ClosedRequest, ClosureError | 'forbidden' | 'request_not_found'>> {
  const { outcome, ...rest } = input;
  if (!deps.policy.can(input.actor, 'regulations:request:resolve')) return err('forbidden');
  return closeRegulationRequest(deps, { ...rest, status: outcome });
}
