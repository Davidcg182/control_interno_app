import type { AuditDto, AuditPlanContentDto, AuditPlanDto } from '@app/audits/contracts';
import { cleanup, configure } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, vi } from 'vitest';

// The first page of a file also loads its modules: over a second when every suite runs at once.
configure({ asyncUtilTimeout: 5_000 });

// jsdom has no layout; Radix measures the arrow of a tooltip with it.
class NoResizeObserver implements ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = NoResizeObserver;

// Nor a canvas: what is drawn is checked in a browser (e2e), and here the points that are sent.
HTMLCanvasElement.prototype.getContext = () => null;
HTMLCanvasElement.prototype.setPointerCapture = () => undefined;

// jsdom has neither object URLs nor downloads: gives the name of each saved file and its content.
export function savedFiles() {
  const saved: { name: string; blob: Blob }[] = [];
  let last = new Blob();
  URL.createObjectURL = (blob: Blob) => {
    last = blob;
    return 'blob:test';
  };
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved.push({ name: this.download, blob: last });
  });
  return saved;
}

// The steps of an audit nobody has moved forward yet.
export const newAuditSteps: AuditDto['steps'] = [
  { step: 'plan', status: 'available' },
  { step: 'checklist', status: 'locked' },
  { step: 'preliminary_report', status: 'locked' },
  { step: 'auditor_evaluation', status: 'locked' },
  { step: 'final_report', status: 'locked' },
  { step: 'improvement_plan', status: 'locked' },
];

export const emptyPlan: AuditPlanContentDto = {
  startDate: '',
  endDate: '',
  auditNumber: '',
  objective: '',
  auditedArea: '',
  auditedProcess: '',
  processOwner: '',
  otherNotified: '',
  scope: '',
  resources: '',
  risksAndOpportunities: '',
  criteria: [],
  otherReferenceDocuments: '',
  methodology: '',
  openingDate: '',
  openingTime: '',
  openingPlace: '',
  closingDate: '',
  closingTime: '',
  closingPlace: '',
  agenda: [],
  observations: '',
};

// What an audit whose plan nobody has written answers to who only reads it.
export const unwrittenPlan: AuditPlanDto = {
  planId: null,
  version: 1,
  content: emptyPlan,
  revision: 0,
  canEdit: false,
  canManage: false,
  lastChange: null,
  missing: [],
  approval: null,
  previousVersions: [],
};

// The shell asks for reminder notices on every page, the home for its summary, and the audit and
// its plan for the participants, the norms and the form; a test that cares overrides these.
export const server = setupServer(
  http.get('/api/reminders', () => HttpResponse.json({ notices: [] })),
  http.get('/api/audit-overview', () => HttpResponse.json({ audits: [], truncated: false })),
  http.get('/api/team', () => HttpResponse.json({ members: [], roles: [] })),
  http.get('/api/form-templates', () => HttpResponse.json({ formTemplates: [], baseForms: [] })),
  http.get('/api/regulations/requests', () => HttpResponse.json({ requests: [] })),
  http.get('/api/operator/regulations/requests', () => HttpResponse.json({ requests: [] })),
  http.get('/api/audits/:auditId/participants', () =>
    HttpResponse.json({ participants: [], canManage: false, candidates: [] }),
  ),
  http.get('/api/audits/:auditId/regulations', () =>
    HttpResponse.json({ selected: [], available: [], canEdit: false, planApproved: false }),
  ),
  http.get('/api/audits/:auditId/plan', () => HttpResponse.json(unwrittenPlan)),
  http.get('/api/audits/:auditId/checklist', () =>
    HttpResponse.json({ status: 'locked', canEdit: false, criteria: [], items: [] }),
  ),
  http.get('/api/audits/:auditId/checklist/form', () =>
    HttpResponse.json({ source: 'official', formVersion: '02' }),
  ),
  http.get('/api/audits/:auditId/plan/suggestions', () =>
    HttpResponse.json({ suggestions: [], uncoveredCodes: [], discarded: 0 }),
  ),
  http.get('/api/audits/:auditId/plan/form', () =>
    HttpResponse.json({ source: 'official', formVersion: '02', signers: [] }),
  ),
);

beforeAll(() => {
  server.listen({ onUnhandledFrame: 'error' });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  server.resetHandlers();
});
afterAll(() => {
  server.close();
});
