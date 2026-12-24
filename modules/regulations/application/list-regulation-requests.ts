import { err, ok, type Result } from '@app/kernel/result';
import type { RegulationRequest, RegulationRequestStatus } from '../domain/regulation-request.ts';
import type { RegulationsActor } from './actor.ts';
import { pick } from './pick.ts';
import type {
  RegulationRequestRepository,
  RegulationsAccessPolicy,
  RegulationsEntityNames,
} from './ports.ts';

type RequestedFields = Pick<
  RegulationRequest,
  'id' | 'kind' | 'norm' | 'sourceCode' | 'articlePrefixes' | 'reason' | 'requestedAt'
>;

const requestedFields = (request: RegulationRequest): RequestedFields =>
  pick(request, 'id', 'kind', 'norm', 'sourceCode', 'articlePrefixes', 'reason', 'requestedAt');

export interface EntityRegulationRequest extends RequestedFields {
  status: RegulationRequestStatus;
  closedAt?: string;
  response?: string;
}

// The head sees the answer, not who signed it.
export async function listRegulationRequests(
  deps: { requests: RegulationRequestRepository; policy: RegulationsAccessPolicy },
  input: { actor: RegulationsActor },
): Promise<Result<EntityRegulationRequest[], 'forbidden'>> {
  const { actor } = input;
  if (!deps.policy.can(actor, 'regulations:request:read')) return err('forbidden');
  const requests = await deps.requests.list(actor.entityId);
  return ok(
    requests.map((request) => ({
      ...requestedFields(request),
      status: request.status,
      ...(request.status === 'pending' ? {} : pick(request, 'closedAt', 'response')),
    })),
  );
}

export interface PendingRequestOverview extends RequestedFields {
  entityId: string;
  entityName: string;
}

// The operator sees which entity asks, not which person.
export async function listPendingRegulationRequests(
  deps: {
    requests: RegulationRequestRepository;
    entityNames: RegulationsEntityNames;
    policy: RegulationsAccessPolicy;
  },
  input: { actor: RegulationsActor },
): Promise<Result<PendingRequestOverview[], 'forbidden'>> {
  if (!deps.policy.can(input.actor, 'regulations:request:resolve')) return err('forbidden');
  const requests = await deps.requests.listPending();
  const names = await deps.entityNames.namesOf([...new Set(requests.map((r) => r.entityId))]);
  const nameOf = new Map(names.map(({ entityId, name }) => [entityId, name]));
  return ok(
    requests.map((request) => ({
      ...requestedFields(request),
      entityId: request.entityId,
      entityName: nameOf.get(request.entityId) ?? request.entityId,
    })),
  );
}
