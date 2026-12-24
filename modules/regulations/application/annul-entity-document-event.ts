import { newId } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import {
  checkDocumentAnnulment,
  type EntityDocumentEvent,
  hasEvent,
} from '../domain/document-history.ts';
import type { RegulationsActor } from './actor.ts';
import { decide } from './decide.ts';
import type {
  EntityDocumentRepository,
  RegulationsAccessPolicy,
  RegulationsActivityLog,
} from './ports.ts';
import { recordActivity } from './record-activity.ts';

export interface AnnulEntityDocumentEventInput {
  actor: RegulationsActor;
  event: EntityDocumentEvent;
  note: string;
  correlationId?: string | undefined;
}

// Either head of control may annul what the other signed: the documents belong to the entity.
export async function annulEntityDocumentEvent(
  deps: {
    documents: EntityDocumentRepository;
    activityLog: RegulationsActivityLog;
    policy: RegulationsAccessPolicy;
  },
  input: AnnulEntityDocumentEventInput,
): Promise<
  Result<{ code: string }, 'forbidden' | 'event_not_found' | 'invalid_note' | 'not_latest'>
> {
  const { actor, event, note, correlationId } = input;
  const { entityId } = actor;
  if (!deps.policy.can(actor, 'regulations:document:annul')) return err('forbidden');
  const history = (await deps.documents.list(entityId)).find((h) => hasEvent(h, event));
  if (!history) return err('event_not_found');
  const { document } = history;
  const requested = {
    id: newId(),
    entityId,
    documentId: document.id,
    event,
    annulledBy: actor.displayName,
    annulledByUserId: actor.userId,
    note,
  };
  const decided = await decide(
    async () =>
      checkDocumentAnnulment(
        (await deps.documents.findHistory(entityId, document.code)) ?? history,
        requested,
      ),
    ({ annulment }) => deps.documents.saveAnnulment(document, annulment),
  );
  if (!decided.ok) return decided;
  const { annulment } = decided.value;
  if (annulment.annulledByUserId === actor.userId) {
    const type =
      event.type === 'version' ? 'entity_document_version' : 'entity_document_retirement';
    await recordActivity(deps.activityLog, actor, {
      id: annulment.id,
      action: 'regulations:document:annulled',
      subject: { type, id: event.id },
      correlationId,
    });
  }
  return ok({ code: document.code });
}
