import { describe, expect, it } from 'vitest';
import * as annualPlan from '../domain/annual-audit-plan.ts';
import { auditParticipantRoles } from '../domain/audit-participant.ts';
import {
  agendaFields,
  auditPlanTextFields,
  emptyAgendaRow,
  emptyAuditPlan,
} from '../domain/audit-plan.ts';
import { auditTypes } from '../domain/audit.ts';
import { auditSteps, stepsOf } from '../domain/audit-steps.ts';
import { maxRegulationsPerAudit } from '../domain/audit-regulations.ts';
import * as checklist from '../domain/checklist.ts';
import { annualPlanStatuses } from '../application/list-annual-audit-plans.ts';
import { maxPdfBytes } from '../application/pdf-file.ts';
import { planSigners, signatureCanvas } from '../domain/drawn-signature.ts';
import { reasonLimits } from '../domain/plan-approval.ts';
import { planAttentionStatuses, startAlerts } from '../domain/plan-attention.ts';
import {
  annualPlanReasonLimits,
  annualPlanStatusSchema,
  approveAuditPlanRequestSchema,
  assignAuditLeadRequestSchema,
  auditOverviewSchema,
  auditParticipantRoleSchema,
  auditPlanContentSchema,
  auditPlanLimits,
  auditRegulationsSchema,
  auditSchema,
  auditsCatalog,
  auditStepSchema,
  auditStepStatusSchema,
  addChecklistItemRequestSchema,
  changeAuditRegulationsRequestSchema,
  checklistLimits,
  checklistPhaseSchema,
  createAuditRequestSchema,
  firstAnnualPlanYear,
  leadCandidatesSchema,
  maxAnnualPlanBytes,
  maxSignedPlanDocumentBytes,
  planReasonLimits,
  planSignerSchema,
} from './index.ts';

describe('audits contracts', () => {
  it('lists the same audit types and participant roles as the domain', () => {
    expect(auditSchema.shape.type.options).toEqual([...auditTypes]);
    expect(auditParticipantRoleSchema.options).toEqual([...auditParticipantRoles]);
  });

  it('accepts the six steps the domain answers, with any of its statuses', () => {
    const { steps } = auditSchema.shape;

    expect(auditStepSchema.options).toEqual([...auditSteps]);
    expect(steps.parse(stepsOf(1))).toEqual(stepsOf(1));
    expect(new Set(auditStepStatusSchema.options)).toEqual(
      new Set(stepsOf(1).map((s) => s.status)),
    );
  });

  it('rejects an audit without exactly six steps', () => {
    const { steps } = auditSchema.shape;

    expect(steps.safeParse(stepsOf(0).slice(1)).success).toBe(false);
    expect(steps.safeParse([...stepsOf(0), ...stepsOf(0).slice(0, 1)]).success).toBe(false);
  });

  it('trims the title before checking its length', () => {
    const leadUserId = '0190f3c1-0000-7000-8000-00000000000a';
    const parsed = createAuditRequestSchema.safeParse({ title: '  ab  ', leadUserId });

    expect(parsed.success).toBe(false);
    expect(createAuditRequestSchema.parse({ title: '  abc  ', leadUserId })).toEqual({
      title: 'abc',
      leadUserId,
    });
  });

  it('requires who leads the new audit and who takes over, as user ids', () => {
    const userId = '0190f3c1-0000-7000-8000-00000000000a';

    expect(createAuditRequestSchema.safeParse({ title: 'Tesorería' }).success).toBe(false);
    expect(
      createAuditRequestSchema.safeParse({ title: 'Tesorería', leadUserId: 'ana' }).success,
    ).toBe(false);
    expect(assignAuditLeadRequestSchema.safeParse({}).success).toBe(false);
    expect(assignAuditLeadRequestSchema.parse({ userId })).toEqual({ userId });
    expect(
      leadCandidatesSchema.parse({ candidates: [{ userId, displayName: 'Ana' }] }).candidates,
    ).toHaveLength(1);
  });

  it('lets a role grant editing an audit, its chosen norms included', () => {
    expect(auditsCatalog.capabilities).toContain('audits:audit:update');
  });

  it('accepts up to the domain limit of distinct, well-formed norm codes on each side', () => {
    const codes = (n: number) => Array.from({ length: n }, (_, i) => `LEY-${String(i + 1)}-2000`);
    const parses = (value: object) =>
      changeAuditRegulationsRequestSchema.safeParse({ add: [], remove: [], ...value }).success;

    expect(parses({})).toBe(true);
    for (const side of ['add', 'remove']) {
      expect(parses({ [side]: codes(maxRegulationsPerAudit) })).toBe(true);
      expect(parses({ [side]: codes(maxRegulationsPerAudit + 1) })).toBe(false);
      expect(parses({ [side]: ['LEY-87-1993', 'LEY-87-1993'] })).toBe(false);
      expect(parses({ [side]: ['ley 87'] })).toBe(false);
      expect(parses({ [side]: undefined })).toBe(false);
    }
  });

  it('rejects a norm that is added and removed at once', () => {
    expect(
      changeAuditRegulationsRequestSchema.safeParse({
        add: ['LEY-87-1993'],
        remove: ['DEC-1083-2015', 'LEY-87-1993'],
      }).success,
    ).toBe(false);
  });

  it('answers a chosen norm that is no longer in force without a title', () => {
    const answer = {
      selected: [{ code: 'LEY-87-1993', title: null, canRemove: false, usedInCriteria: [2] }],
      available: [{ code: 'DEC-1083-2015', title: 'Decreto 1083 de 2015' }],
      canEdit: true,
      planApproved: false,
    };

    expect(auditRegulationsSchema.parse(answer)).toEqual(answer);
  });

  it('takes the signatures, the reason and the files the domain takes', () => {
    const { signatures } = approveAuditPlanRequestSchema.shape;
    const at = (x: number, y: number) => signatures.safeParse({ lead_auditor: [[[x, y]]] }).success;

    expect(Object.keys(signatures.shape)).toEqual([...planSigners]);
    expect(planSignerSchema.options).toEqual([...planSigners]);
    expect(at(signatureCanvas.width, signatureCanvas.height)).toBe(true);
    expect(at(signatureCanvas.width + 1, 0)).toBe(false);
    expect(at(0, signatureCanvas.height + 1)).toBe(false);
    expect(planReasonLimits).toEqual(reasonLimits);
    expect(maxSignedPlanDocumentBytes).toBe(maxPdfBytes);
  });

  it('takes an annual plan with the limits and the statuses of the application', () => {
    expect(annualPlanStatusSchema.options).toEqual([...annualPlanStatuses]);
    expect(annualPlanReasonLimits).toEqual(annualPlan.annualPlanReasonLimits);
    expect(firstAnnualPlanYear).toBe(annualPlan.firstAnnualPlanYear);
    expect(maxAnnualPlanBytes).toBe(maxPdfBytes);
  });

  it('answers what is pending in a plan as the domain says it', () => {
    const { plan } = auditOverviewSchema.shape.audits.element.shape;

    expect(plan.shape.status.options).toEqual([...planAttentionStatuses]);
    expect(plan.shape.start.unwrap().shape.alert.options).toEqual([...startAlerts]);
  });

  it('takes the questions of a checklist the domain takes', () => {
    const accepts = (question: string) =>
      addChecklistItemRequestSchema.safeParse({ phase: 'act', question, criterion: null }).success;

    expect(checklistPhaseSchema.options).toEqual([...checklist.pdcaPhases]);
    expect(checklistLimits).toEqual(checklist.checklistLimits);
    expect(accepts(` ${'x'.repeat(checklistLimits.question)} `)).toBe(true);
    expect(accepts('x'.repeat(checklistLimits.question + 1))).toBe(false);
    expect(accepts(' \n ')).toBe(false);
  });

  describe('the content of a plan', () => {
    const accepts = (content: object) =>
      auditPlanContentSchema.safeParse({ ...emptyAuditPlan, ...content }).success;
    const text = (length: number) => 'x'.repeat(length);
    const times = <T>(length: number, item: T) => Array.from({ length }, () => item);

    it('has the same fields as the domain, and all may be empty', () => {
      expect(Object.keys(auditPlanContentSchema.shape).sort()).toEqual(
        [...auditPlanTextFields, 'criteria', 'agenda'].sort(),
      );
      expect(Object.keys(auditPlanContentSchema.shape.agenda.element.shape).sort()).toEqual(
        [...agendaFields].sort(),
      );
      expect(auditPlanContentSchema.parse(emptyAuditPlan)).toEqual(emptyAuditPlan);
    });

    it('limits the length of every text and of the lists', () => {
      const { short, long, criterion, criteria, agenda } = auditPlanLimits;
      const oneCriterion = { regulationCode: null, text: 'x' };

      expect([short, long, criterion, criteria, agenda]).toEqual([200, 4000, 2000, 50, 40]);
      expect(accepts({ auditedArea: text(short), scope: text(long) })).toBe(true);
      expect(accepts({ auditedArea: text(short + 1) })).toBe(false);
      expect(accepts({ scope: text(long + 1) })).toBe(false);
      expect(accepts({ criteria: [{ regulationCode: null, text: text(criterion) }] })).toBe(true);
      expect(accepts({ criteria: [{ regulationCode: null, text: text(criterion + 1) }] })).toBe(
        false,
      );
      expect(accepts({ criteria: times(criteria, oneCriterion) })).toBe(true);
      expect(accepts({ criteria: times(criteria + 1, oneCriterion) })).toBe(false);
      expect(accepts({ agenda: times(agenda, emptyAgendaRow) })).toBe(true);
      expect(accepts({ agenda: times(agenda + 1, emptyAgendaRow) })).toBe(false);
      expect(accepts({ agenda: [{ ...emptyAgendaRow, place: text(short + 1) }] })).toBe(false);
    });

    it('takes real days and 24-hour times, or nothing', () => {
      expect(accepts({ startDate: '2028-02-29', openingTime: '23:59' })).toBe(true);
      for (const startDate of ['2026-02-29', '10/12/2026', '12026-12-10']) {
        expect(accepts({ startDate })).toBe(false);
      }
      for (const openingTime of ['24:00', '8:00', '08:00:00', '08:60']) {
        expect(accepts({ openingTime })).toBe(false);
      }
    });

    it('rejects what jsonb cannot keep, and a code that is not of a norm', () => {
      for (const broken of ['a\u0000b', 'a\ud83d', '\ude42b']) {
        expect(accepts({ scope: broken })).toBe(false);
        expect(accepts({ auditedArea: broken })).toBe(false);
        expect(accepts({ criteria: [{ regulationCode: null, text: broken }] })).toBe(false);
        expect(accepts({ agenda: [{ ...emptyAgendaRow, activity: broken }] })).toBe(false);
      }
      expect(accepts({ scope: 'línea 1\nlínea 2 🙂' })).toBe(true);
      expect(accepts({ criteria: [{ regulationCode: 'ley 87', text: '' }] })).toBe(false);
    });
  });
});
