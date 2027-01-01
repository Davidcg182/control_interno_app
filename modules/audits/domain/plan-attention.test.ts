import { describe, expect, it } from 'vitest';
import { type AuditPlanContent, emptyAgendaRow } from './audit-plan.ts';
import { byUrgency, planAttentionOf, type PlanToAttend } from './plan-attention.ts';
import { completePlan } from './testing/complete-plan.ts';

const today = '2026-12-12';
const planOf = (content: Partial<AuditPlanContent> = {}, version = 1) => ({
  version,
  content: { ...completePlan, startDate: '2027-03-01', ...content },
});
const attention = (changes: Partial<PlanToAttend> = {}, on = today) =>
  planAttentionOf(
    {
      plan: planOf(),
      chosenCodes: ['LEY-87-1993'],
      completedSteps: 0,
      drawn: [],
      hasSignedDocument: false,
      ...changes,
    },
    on,
  );

describe('what a plan nobody approved still needs (CA3, CA4)', () => {
  it('is the norms and every box while nobody wrote it', () => {
    expect(attention({ plan: null, chosenCodes: [] })).toEqual({
      status: 'pending',
      regulationsMissing: true,
      missingBoxes: 20,
      start: null,
      pendingSignatures: [],
    });
  });

  it('counts the empty boxes, and the norms apart', () => {
    const plan = planOf({ scope: '', criteria: [] });

    expect(attention({ plan })).toMatchObject({ regulationsMissing: false, missingBoxes: 2 });
    expect(attention({ plan, chosenCodes: [] })).toMatchObject({
      regulationsMissing: true,
      missingBoxes: 2,
    });
  });

  it('counts the agenda once, however many cells are empty', () => {
    const activity = { ...emptyAgendaRow, activity: 'Apertura' };

    expect(attention({ plan: planOf({ agenda: [activity, activity] }) }).missingBoxes).toBe(1);
    expect(attention({ plan: planOf({ agenda: [] }) }).missingBoxes).toBe(1);
  });

  it('is only the approval when it is complete, again if it was approved before', () => {
    const complete = { regulationsMissing: false, missingBoxes: 0, pendingSignatures: [] };

    expect(attention()).toMatchObject({ status: 'pending', ...complete });
    expect(attention({ plan: planOf({}, 2) })).toMatchObject({
      status: 'to_reapprove',
      ...complete,
    });
  });
});

describe('what an approved plan still needs (CA4)', () => {
  const approved = { plan: null, chosenCodes: [], completedSteps: 1 };

  it('is the signatures nobody drew, until there is a signed document', () => {
    expect(attention(approved)).toEqual({
      status: 'approved',
      regulationsMissing: false,
      missingBoxes: 0,
      start: null,
      pendingSignatures: ['lead_auditor', 'process_owner'],
    });
    expect(attention({ ...approved, drawn: ['lead_auditor'] }).pendingSignatures).toEqual([
      'process_owner',
    ]);
    expect(
      attention({ ...approved, drawn: ['lead_auditor', 'process_owner'] }).pendingSignatures,
    ).toEqual([]);
    expect(attention({ ...approved, hasSignedDocument: true }).pendingSignatures).toEqual([]);
  });
});

describe('the notice of the start date (CA5)', () => {
  const startOf = (startDate: string, on = today) =>
    attention({ plan: planOf({ startDate }) }, on).start;

  it.each([
    ['2026-12-18', null],
    ['2026-12-17', 'soon'],
    ['2026-12-12', 'soon'],
    ['2026-12-11', 'overdue'],
  ])('for %s is %s', (date, alert) => {
    expect(startOf(date)).toEqual(alert && { date, alert });
  });

  it('crosses the end of a month and of a year', () => {
    expect(startOf('2027-01-03', '2026-12-29')).toMatchObject({ alert: 'soon' });
    expect(startOf('2027-01-04', '2026-12-29')).toBeNull();
    expect(startOf('2028-03-01', '2028-02-25')).toMatchObject({ alert: 'soon' });
    expect(startOf('2028-03-02', '2028-02-25')).toBeNull();
  });

  it('is none without a date nor once it is approved', () => {
    expect(startOf('')).toBeNull();
    expect(
      attention({ plan: planOf({ startDate: '2026-12-01' }), completedSteps: 1 }).start,
    ).toBeNull();
  });
});

describe('the order by urgency (CA6)', () => {
  it('goes from overdue to soon and the rest, the closest date first', () => {
    const plans = ['2027-03-01', '2026-12-16', '2026-11-01', '', '2026-12-13', '2026-12-10'].map(
      (startDate) => ({
        startDate,
        ...attention({ plan: planOf({ startDate }) }),
      }),
    );

    expect(plans.sort(byUrgency).map((p) => p.startDate)).toEqual([
      '2026-12-10',
      '2026-11-01',
      '2026-12-13',
      '2026-12-16',
      '2027-03-01',
      '',
    ]);
  });
});
