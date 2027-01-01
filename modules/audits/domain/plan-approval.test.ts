import { describe, expect, it } from 'vitest';
import {
  type AuditPlanContent,
  auditPlanTextFields,
  emptyAgendaRow,
  emptyAuditPlan,
} from './audit-plan.ts';
import { completePlan } from './testing/complete-plan.ts';
import {
  approvePlan,
  missingForApproval,
  pendingSignatures,
  startNewVersion,
} from './plan-approval.ts';

const codes = ['LEY-87-1993'];
const missing = (content: Partial<AuditPlanContent>, chosen = codes) =>
  missingForApproval({ ...completePlan, ...content }, chosen);

describe('what a plan needs to be approved (CA2)', () => {
  it('is nothing else when every box has something', () => {
    expect(missing({})).toEqual([]);
  });

  it.each(
    auditPlanTextFields.filter((f) => !['observations', 'otherReferenceDocuments'].includes(f)),
  )('is %s when it is empty', (field) => {
    expect(missing({ [field]: '' })).toEqual([field]);
  });

  it('is neither the observations nor other documents: the norms are the reference', () => {
    expect(missing({ observations: '', otherReferenceDocuments: '' })).toEqual([]);
    expect(missing({ otherReferenceDocuments: 'Manual' }, [])).toEqual(['referenceDocuments']);
  });

  it('is at least one criterion, which may be only a norm', () => {
    expect(missing({ criteria: [] })).toEqual(['criteria']);
    expect(missing({ criteria: [{ regulationCode: 'LEY-87-1993', text: '' }] })).toEqual([]);
  });

  it('is at least one activity, and every cell of each one', () => {
    const [row = emptyAgendaRow] = completePlan.agenda;

    expect(missing({ agenda: [] })).toEqual(['agenda']);
    expect(missing({ agenda: [row, { ...row, place: '', endTime: '' }] })).toEqual([
      'agenda.1.endTime',
      'agenda.1.place',
    ]);
  });

  it('comes in the order of the form', () => {
    expect(missingForApproval(emptyAuditPlan, [])).toEqual([
      'startDate',
      'endDate',
      'auditNumber',
      'objective',
      'auditedArea',
      'auditedProcess',
      'processOwner',
      'otherNotified',
      'scope',
      'resources',
      'risksAndOpportunities',
      'criteria',
      'referenceDocuments',
      'methodology',
      'openingDate',
      'openingTime',
      'openingPlace',
      'closingDate',
      'closingTime',
      'closingPlace',
      'agenda',
    ]);
  });
});

describe('approving a plan', () => {
  const plan = { revision: 3, content: completePlan };
  const state = { plan, chosenCodes: codes, completedSteps: 0 };
  const read = { revision: 3, chosenCodes: codes };

  it('completes its step', () => {
    expect(approvePlan(state, read)).toEqual({ ok: true, value: 1 });
  });

  it('refuses for the first of its reasons (CA2, CA5, CA6)', () => {
    const incomplete = { ...plan, content: { ...completePlan, scope: '' } };
    const errorOf = (...args: Parameters<typeof approvePlan>) => {
      const result = approvePlan(...args);
      return result.ok ? undefined : result;
    };

    const all = { plan: incomplete, chosenCodes: [], completedSteps: 1 };
    expect(errorOf(all, { revision: 2, chosenCodes: codes })).toEqual({
      ok: false,
      error: 'plan_approved',
    });
    expect(errorOf({ ...all, completedSteps: 0 }, { revision: 2, chosenCodes: [] })?.error).toBe(
      'plan_changed',
    );
    expect(errorOf({ ...all, completedSteps: 0 }, { revision: 3, chosenCodes: [] })?.error).toBe(
      'regulations_required',
    );
    expect(errorOf({ ...state, plan: incomplete }, read)).toEqual({
      ok: false,
      error: 'plan_incomplete',
      fields: ['scope'],
    });
  });

  it('refuses when the norms are no longer the ones that were read (CA6)', () => {
    for (const chosenCodes of [[...codes, 'DEC-1083-2015'], ['DEC-1083-2015'], []]) {
      expect(approvePlan(state, { ...read, chosenCodes })).toEqual({
        ok: false,
        error: 'plan_changed',
      });
    }
  });

  it('has nothing to approve while nobody wrote it', () => {
    const result = approvePlan({ ...state, plan: null }, { ...read, revision: 0 });

    expect(result).toMatchObject({ ok: false, error: 'plan_incomplete' });
  });
});

describe('the signatures still missing (CA4, CA8)', () => {
  it('are the ones nobody drew, until there is a signed document', () => {
    expect(pendingSignatures([], false)).toEqual(['lead_auditor', 'process_owner']);
    expect(pendingSignatures(['lead_auditor'], false)).toEqual(['process_owner']);
    expect(pendingSignatures(['process_owner'], false)).toEqual(['lead_auditor']);
    expect(pendingSignatures(['lead_auditor', 'process_owner'], false)).toEqual([]);
    expect(pendingSignatures([], true)).toEqual([]);
  });
});

describe('a new version of an approved plan (CA10)', () => {
  const reason = 'Cambió el alcance';

  it('opens the plan again, and every later step waits', () => {
    expect(startNewVersion(1, `  ${reason} `)).toEqual({
      ok: true,
      value: { reason, completedSteps: 0 },
    });
    expect(startNewVersion(4, reason)).toMatchObject({ value: { completedSteps: 0 } });
  });

  it('asks for a reason of 10 to 500 characters', () => {
    for (const wrong of ['', '         x         ', 'x'.repeat(501)]) {
      expect(startNewVersion(1, wrong)).toEqual({ ok: false, error: 'reason_required' });
    }
    expect(startNewVersion(1, 'x'.repeat(10)).ok).toBe(true);
    expect(startNewVersion(1, 'x'.repeat(500)).ok).toBe(true);
  });

  it('needs an approved one', () => {
    expect(startNewVersion(0, reason)).toEqual({ ok: false, error: 'plan_not_approved' });
  });
});
