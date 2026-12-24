import { err, ok, type Result } from '@app/kernel/result';
import { liveHistory } from '../domain/document-history.ts';
import { checkRetirement, type RetirementError } from '../domain/retirement.ts';
import type { RegulationsActor } from './actor.ts';
import { decide } from './decide.ts';
import type {
  EntityDocumentRepository,
  RegulationsAccessPolicy,
  RegulationsActivityLog,
} from './ports.ts';
import { recordActivity } from './record-activity.ts';

export interface RetireEntityDocumentInput {
  actor: RegulationsActor;
  // Reserved by the idempotency key: a retry finds the retirement it already stored.
  retirementId: string;
  code: string;
  retiredFrom: string;
  note: string;
  correlationId?: string | undefined;
}

export async function retireEntityDocument(
  deps: {
    documents: EntityDocumentRepository;
    activityLog: RegulationsActivityLog;
    policy: RegulationsAccessPolicy;
  },
  input: RetireEntityDocumentInput,
): Promise<
  Result<
    { retirementId: string; code: string; retiredFrom: string },
    RetirementError | 'forbidden' | 'document_not_found'
  >
> {
  const { actor, retirementId, code, retiredFrom, note, correlationId } = input;
  const { entityId } = actor;
  if (!deps.policy.can(actor, 'regulations:document:retire')) return err('forbidden');
  const history = await deps.documents.findHistory(entityId, code);
  if (!history) return err('document_not_found');
  const { document } = history;
  const decided = await decide(
    async () => {
      const current = (await deps.documents.findHistory(entityId, code)) ?? history;
      const retried = current.retirements.find((r) => r.id === retirementId);
      if (retried) return ok({ status: 'repeated' as const, retirement: retried });
      const { versions, retirements } = liveHistory(current);
      return checkRetirement(versions, retirements, {
        id: retirementId,
        entityId,
        sourceId: document.id,
        retiredFrom,
        retiredBy: actor.displayName,
        retiredByUserId: actor.userId,
        note,
      });
    },
    ({ retirement }) => deps.documents.saveRetirement(document, retirement),
  );
  if (!decided.ok) return decided;
  const { retirement } = decided.value;
  if (retirement.retiredByUserId === actor.userId) {
    await recordActivity(deps.activityLog, actor, {
      id: retirement.id,
      action: 'regulations:document:retired',
      subject: { type: 'entity_document_retirement', id: retirement.id },
      correlationId,
    });
  }
  return ok({ retirementId: retirement.id, code, retiredFrom: retirement.retiredFrom });
}
