import { err, ok, type Result } from '@app/kernel/result';
import {
  annulmentOf,
  type DocumentHistory,
  type EntityDocumentEvent,
  lastLiveEvent,
  liveHistory,
} from '../domain/document-history.ts';
import type { EntityDocumentKind } from '../domain/entity-document.ts';
import { effectiveAt } from '../domain/retirement.ts';
import type { RegulationsActor } from './actor.ts';
import type { EntityDocumentRepository, RegulationsAccessPolicy } from './ports.ts';

export const documentStatuses = ['effective', 'scheduled', 'retired', 'none'] as const;
export type DocumentStatus = (typeof documentStatuses)[number];

interface EventSummary {
  id: string;
  date: string;
  signedBy: string;
  note: string;
  annullable: boolean;
  annulment: { annulledBy: string; note: string } | null;
}

export type DocumentEventSummary =
  | (EventSummary & {
      type: 'version';
      officialVersion: string;
      sourceFile: string;
      pageCount: number;
      sectionCount: number;
      // The version that governs today.
      effective: boolean;
    })
  | (EventSummary & { type: 'retirement' });

export interface EntityDocumentSummary {
  code: string;
  title: string;
  kind: EntityDocumentKind;
  status: DocumentStatus;
  retirable: boolean;
  events: DocumentEventSummary[];
}

function summaryOf(history: DocumentHistory, today: string): EntityDocumentSummary {
  const live = liveHistory(history);
  const state = effectiveAt(live.versions, live.retirements, today);
  const last = lastLiveEvent(history);
  const common = (event: EntityDocumentEvent, signedBy: string, note: string) => {
    const annulment = annulmentOf(history, event);
    return {
      id: event.id,
      signedBy,
      note,
      annullable: last?.type === event.type && last.id === event.id,
      annulment: annulment ? { annulledBy: annulment.annulledBy, note: annulment.note } : null,
    };
  };
  const events: DocumentEventSummary[] = [
    ...history.versions.map((v) => ({
      type: 'version' as const,
      ...common({ type: 'version', id: v.id }, v.registeredBy, v.note),
      date: v.effectiveFrom,
      officialVersion: v.officialVersion,
      sourceFile: v.sourceFile,
      pageCount: v.pageCount,
      sectionCount: v.sectionCount,
      effective: state.status === 'effective' && state.value.id === v.id,
    })),
    ...history.retirements.map((r) => ({
      type: 'retirement' as const,
      ...common({ type: 'retirement', id: r.id }, r.retiredBy, r.note),
      date: r.retiredFrom,
    })),
  ];
  const { code, title, kind } = history.document;
  return {
    code,
    title,
    kind,
    status: state.status === 'none' && last ? 'scheduled' : state.status,
    retirable: last?.type === 'version',
    events: events.toSorted((a, b) => b.date.localeCompare(a.date)),
  };
}

export async function listEntityDocuments(
  deps: {
    documents: EntityDocumentRepository;
    policy: RegulationsAccessPolicy;
    today: () => string;
  },
  input: { actor: RegulationsActor },
): Promise<Result<EntityDocumentSummary[], 'forbidden'>> {
  const { actor } = input;
  if (!deps.policy.can(actor, 'regulations:document:read')) return err('forbidden');
  const histories = await deps.documents.list(actor.entityId);
  return ok(histories.map((history) => summaryOf(history, deps.today())));
}
