import { newId } from '@app/kernel/id';
import { err, ok } from '@app/kernel/result';
import type { AuditProps } from '../../domain/audit.ts';
import type { AuditParticipant } from '../../domain/audit-participant.ts';
import type { AuditActor } from '../actor.ts';
import type {
  AuditAccessPolicy,
  AuditActivity,
  AuditActivityLog,
  AuditRegulations,
  AuditRepository,
  AuditView,
  AvailableRegulation,
  RegulationSearchRequest,
} from '../ports.ts';
import type { AuditRegulationsFixture } from './audit-regulations-contract.ts';

// The national norms in force and the entity documents the fake knows, as the contract expects.
export const inMemoryRegulationsFixture: AuditRegulationsFixture = {
  asOf: '2026-12-12',
  entityId: '0190f3c1-0000-7000-8000-00000000000a',
  otherEntityId: '0190f3c1-0000-7000-8000-00000000000b',
  chosen: { code: 'LEY-87-1993', title: 'Ley 87 de 1993' },
  notChosen: { code: 'LEY-1474-2011', title: 'Ley 1474 de 2011' },
  entityDocumentCode: 'PR-EM-01',
  query: 'funciones de la oficina de control interno',
  referenceToNotChosen: 'artículo 9 de la Ley 1474 de 2011',
};

const availableRegulations: AvailableRegulation[] = [
  { code: 'DEC-1083-2015', title: 'Decreto 1083 de 2015' },
  inMemoryRegulationsFixture.notChosen,
  inMemoryRegulationsFixture.chosen,
];

export interface InMemoryAuditRegulations {
  regulations: AuditRegulations;
  store: { searches: RegulationSearchRequest[]; availableAsOf: string[]; down: boolean };
}

// Answers like the regulations module: none chosen is "no source" before any search, a reference
// to a norm not chosen is outside_selection, and an entity sees only its own documents.
export function createInMemoryAuditRegulations(): InMemoryAuditRegulations {
  const store: InMemoryAuditRegulations['store'] = { searches: [], availableAsOf: [], down: false };
  const fixture = inMemoryRegulationsFixture;
  const regulations: AuditRegulations = {
    listAvailable: ({ asOf }) => {
      store.availableAsOf.push(asOf);
      return Promise.resolve(availableRegulations);
    },
    search: (request) => {
      if (store.down) return Promise.resolve(err('unavailable'));
      store.searches.push(request);
      const noSource = (reason: string) =>
        ok({ outcome: 'no_source' as const, reason, explanation: `Sin fuente: ${reason}.` });
      if (request.codes.length === 0) return Promise.resolve(noSource('none_selected'));
      const named = availableRegulations.find((r) => request.query.includes(r.title));
      if (named && !request.codes.includes(named.code)) {
        return Promise.resolve(noSource('outside_selection'));
      }
      const national = availableRegulations.filter((r) => request.codes.includes(r.code));
      const own = request.entityId === fixture.entityId ? [fixture.entityDocumentCode] : [];
      const sources = [
        ...own.map((code) => ({ code, title: `Procedimiento ${code}` })),
        ...national,
      ].map((r, i) => ({
        documentCode: r.code,
        documentTitle: r.title,
        citation: `${r.code}, art. 1`,
        quote: 'Texto citado',
        similarity: 0.9 - i * 0.01,
      }));
      return Promise.resolve(ok({ outcome: 'source' as const, sources }));
    },
  };
  return { regulations, store };
}

export interface InMemoryAudits {
  store: {
    audits: (AuditProps & { createdAt: Date })[];
    participants: AuditParticipant[];
    activityEntries: AuditActivity[];
    users: { entityId: string; userId: string }[];
    selections: { entityId: string; auditId: string; codes: string[] }[];
  };
  regulationsStore: InMemoryAuditRegulations['store'];
  audits: AuditRepository;
  activityLog: AuditActivityLog;
  policy: AuditAccessPolicy;
  regulations: AuditRegulations;
  today: () => string;
}

// Behaves like the adapters: reads are scoped to the entity and to the participant, writes are
// idempotent by id, and an entry must be recorded by a user of its entity (the platform's FK).
export function createInMemoryAudits(
  options: { now: () => Date } = { now: () => new Date() },
): InMemoryAudits {
  const store: InMemoryAudits['store'] = {
    audits: [],
    participants: [],
    activityEntries: [],
    users: [],
    selections: [],
  };

  const viewsOf = (entityId: string, userId: string): AuditView[] =>
    store.participants
      .filter((p) => p.entityId === entityId && p.userId === userId)
      .flatMap((p) => {
        const audit = store.audits.find((a) => a.entityId === entityId && a.id === p.auditId);
        if (!audit) return [];
        const { id, title, type, createdAt } = audit;
        return [{ id, title, type, role: p.role, createdAt }];
      });

  const audits: AuditRepository = {
    create: (audit, lead) => {
      if (!store.audits.some((a) => a.entityId === audit.entityId && a.id === audit.id)) {
        const { id, entityId, title, type } = audit;
        store.audits.push({ id, entityId, title, type, createdAt: options.now() });
        store.participants.push(lead);
      }
      return Promise.resolve();
    },
    findForParticipant: (entityId, auditId, userId) =>
      Promise.resolve(viewsOf(entityId, userId).find((v) => v.id === auditId) ?? null),
    listForParticipant: (entityId, userId, limit) =>
      Promise.resolve(
        viewsOf(entityId, userId)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .slice(0, limit),
      ),
    findSelection: (entityId, auditId) =>
      Promise.resolve([
        ...(store.selections.find((s) => s.entityId === entityId && s.auditId === auditId)?.codes ??
          []),
      ]),
    saveSelection: (entityId, selection) => {
      store.selections = store.selections.filter(
        (s) => !(s.entityId === entityId && s.auditId === selection.auditId),
      );
      store.selections.push({ entityId, auditId: selection.auditId, codes: [...selection.codes] });
      return Promise.resolve();
    },
  };

  const activityLog: AuditActivityLog = {
    record: (entry) => {
      if (
        !store.users.some((u) => u.entityId === entry.entityId && u.userId === entry.recordedBy)
      ) {
        return Promise.reject(new Error('recorded_by is not a user of the entity'));
      }
      if (!store.activityEntries.some((e) => e.id === entry.id)) store.activityEntries.push(entry);
      return Promise.resolve();
    },
  };

  const policy: AuditAccessPolicy = {
    can: (actor, capability) => actor.capabilities.includes(capability),
  };

  const regulations = createInMemoryAuditRegulations();
  return {
    store,
    regulationsStore: regulations.store,
    audits,
    activityLog,
    policy,
    regulations: regulations.regulations,
    today: () => inMemoryRegulationsFixture.asOf,
  };
}

export const auditorCapabilities = [
  'audits:access',
  'audits:audit:create',
  'audits:audit:read',
  'audits:audit:update',
];

export function plantAuditor(
  audits: InMemoryAudits,
  options: { entityId?: string } = {},
): AuditActor {
  const user = { entityId: options.entityId ?? newId(), userId: newId() };
  audits.store.users.push(user);
  return { ...user, capabilities: auditorCapabilities, modules: ['audits'] };
}
