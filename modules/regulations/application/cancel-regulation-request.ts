import { err, type Result } from '@app/kernel/result';
import type { ClosureError } from '../domain/regulation-request.ts';
import type { RegulationsActor } from './actor.ts';
import {
  type CloseDeps,
  type ClosedRequest,
  closeRegulationRequest,
} from './close-regulation-request.ts';
import type { RegulationsAccessPolicy } from './ports.ts';

export async function cancelRegulationRequest(
  deps: CloseDeps & { policy: RegulationsAccessPolicy },
  input: { actor: RegulationsActor; requestId: string; correlationId?: string },
): Promise<Result<ClosedRequest, ClosureError | 'forbidden' | 'request_not_found'>> {
  const { actor } = input;
  if (!deps.policy.can(actor, 'regulations:request:create')) return err('forbidden');
  return closeRegulationRequest(deps, { ...input, entityId: actor.entityId, status: 'cancelled' });
}
