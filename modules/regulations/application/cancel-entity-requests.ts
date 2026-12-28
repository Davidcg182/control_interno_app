import { err, ok, type Result } from '@app/kernel/result';
import type { RegulationsActor } from './actor.ts';
import type { RegulationRequestRepository, RegulationsAccessPolicy } from './ports.ts';

const response = 'Desactivación de la entidad';

// The operator deactivated the entity: nobody there can follow its requests. No entries of its own,
// closureId is already the one of the deactivation.
export async function cancelEntityRequests(
  deps: {
    requests: RegulationRequestRepository;
    policy: RegulationsAccessPolicy;
    now: () => Date;
  },
  input: { actor: RegulationsActor; entityId: string; closureId: string },
): Promise<Result<void, 'forbidden'>> {
  const { actor, entityId, closureId } = input;
  if (!deps.policy.can(actor, 'regulations:request:resolve')) return err('forbidden');
  await deps.requests.closePending(entityId, {
    status: 'cancelled',
    response,
    closureId,
    closedBy: actor.userId,
    closedAt: deps.now().toISOString(),
  });
  return ok(undefined);
}
