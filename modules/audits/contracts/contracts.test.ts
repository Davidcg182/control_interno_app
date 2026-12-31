import { describe, expect, it } from 'vitest';
import { auditParticipantRoles } from '../domain/audit-participant.ts';
import { auditTypes } from '../domain/audit.ts';
import { auditSteps, stepsOf } from '../domain/audit-steps.ts';
import { maxRegulationsPerAudit } from '../domain/audit-regulations.ts';
import {
  assignAuditLeadRequestSchema,
  auditParticipantRoleSchema,
  auditRegulationsSchema,
  auditSchema,
  auditsCatalog,
  auditStepSchema,
  auditStepStatusSchema,
  changeAuditRegulationsRequestSchema,
  createAuditRequestSchema,
  leadCandidatesSchema,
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
      selected: [{ code: 'LEY-87-1993', title: null, canRemove: false }],
      available: [{ code: 'DEC-1083-2015', title: 'Decreto 1083 de 2015' }],
      canEdit: true,
    };

    expect(auditRegulationsSchema.parse(answer)).toEqual(answer);
  });
});
