import type { AuditDto } from '@app/audits/contracts';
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

// The shell asks for reminder notices on every page, and the audit detail for its participants,
// norms and plan form; a test that cares overrides these.
export const server = setupServer(
  http.get('/api/reminders', () => HttpResponse.json({ notices: [] })),
  http.get('/api/audits/:auditId/participants', () =>
    HttpResponse.json({ participants: [], canManage: false, candidates: [] }),
  ),
  http.get('/api/audits/:auditId/regulations', () =>
    HttpResponse.json({ selected: [], available: [], canEdit: false }),
  ),
  http.get('/api/audits/:auditId/plan/form', () =>
    HttpResponse.json({ source: 'official', formVersion: '02' }),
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
