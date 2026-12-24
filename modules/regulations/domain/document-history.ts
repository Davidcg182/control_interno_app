import { err, ok, type Result } from '@app/kernel/result';
import type { EntityDocument, EntityDocumentVersion } from './entity-document.ts';
import type { Retirement } from './retirement.ts';
import { isNote } from './signature.ts';

export type EntityDocumentRetirement = Retirement & {
  readonly id: string;
  readonly entityId: string;
};

export interface EntityDocumentEvent {
  readonly type: 'version' | 'retirement';
  readonly id: string;
}

// The event stops counting as if it had never happened, and stays in the history.
export interface EntityDocumentAnnulment {
  readonly id: string;
  readonly entityId: string;
  readonly documentId: string;
  readonly event: EntityDocumentEvent;
  readonly annulledBy: string;
  readonly annulledByUserId: string;
  readonly note: string;
}

export interface StoredDocumentVersion extends EntityDocumentVersion {
  // The sections a search can find.
  readonly sectionCount: number;
}

export interface DocumentHistory {
  readonly document: EntityDocument;
  readonly versions: readonly StoredDocumentVersion[];
  readonly retirements: readonly EntityDocumentRetirement[];
  readonly annulments: readonly EntityDocumentAnnulment[];
}

export const annulmentOf = (history: DocumentHistory, event: EntityDocumentEvent) =>
  history.annulments.find((a) => a.event.type === event.type && a.event.id === event.id);

export const hasEvent = (history: DocumentHistory, event: EntityDocumentEvent): boolean =>
  (event.type === 'version' ? history.versions : history.retirements).some(
    (e) => e.id === event.id,
  );

export const liveHistory = (history: DocumentHistory) => ({
  versions: history.versions.filter((v) => !annulmentOf(history, { type: 'version', id: v.id })),
  retirements: history.retirements.filter(
    (r) => !annulmentOf(history, { type: 'retirement', id: r.id }),
  ),
});

// Dates never tie among the live events: every registration and retirement goes after the last.
export function lastLiveEvent(
  history: DocumentHistory,
): (EntityDocumentEvent & { readonly date: string }) | undefined {
  const { versions, retirements } = liveHistory(history);
  return [
    ...versions.map(({ id, effectiveFrom }) => ({
      type: 'version' as const,
      id,
      date: effectiveFrom,
    })),
    ...retirements.map(({ id, retiredFrom }) => ({
      type: 'retirement' as const,
      id,
      date: retiredFrom,
    })),
  ].toSorted((a, b) => b.date.localeCompare(a.date))[0];
}

export interface DocumentRegistrationCheck {
  readonly status: 'new' | 'repeated';
  readonly versionId: string;
}

// Same rule as approving a national version: a registration takes effect after every live event,
// so the past of issued reports is not rewritten. The text that already closes the history is not
// registered twice; once retired or replaced, the same text may come back.
export function checkDocumentRegistration(
  history: DocumentHistory | null,
  requested: Pick<EntityDocumentVersion, 'id' | 'effectiveFrom' | 'contentSha256'>,
): Result<DocumentRegistrationCheck, 'effective_from_not_after_current'> {
  if (history?.versions.some((v) => v.id === requested.id)) {
    return ok({ status: 'repeated', versionId: requested.id });
  }
  const last = history ? lastLiveEvent(history) : undefined;
  const same = history?.versions.find(
    (v) => v.id === last?.id && v.contentSha256 === requested.contentSha256,
  );
  if (same) return ok({ status: 'repeated', versionId: same.id });
  if (last && last.date >= requested.effectiveFrom) return err('effective_from_not_after_current');
  return ok({ status: 'new', versionId: requested.id });
}

export interface DocumentAnnulmentCheck {
  readonly status: 'new' | 'repeated';
  readonly annulment: EntityDocumentAnnulment;
}

// Only the last live event: annulling one in the middle would change what governed without a
// trace in the events after it. Repeating an annulment returns the one stored.
export function checkDocumentAnnulment(
  history: DocumentHistory,
  requested: EntityDocumentAnnulment,
): Result<DocumentAnnulmentCheck, 'invalid_note' | 'not_latest'> {
  const note = requested.note.trim();
  if (!isNote(note)) return err('invalid_note');
  const stored = annulmentOf(history, requested.event);
  if (stored) return ok({ status: 'repeated', annulment: stored });
  const last = lastLiveEvent(history);
  if (last?.type !== requested.event.type || last.id !== requested.event.id) {
    return err('not_latest');
  }
  return ok({ status: 'new', annulment: { ...requested, note } });
}
