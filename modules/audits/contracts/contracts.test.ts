import { describe, expect, it } from 'vitest';
import { auditParticipantRoles } from '../domain/audit-participant.ts';
import { auditTypes } from '../domain/audit.ts';
import { maxRegulationsPerAudit } from '../domain/audit-regulations.ts';
import {
  assignAuditLeadRequestSchema,
  auditParticipantRoleSchema,
  auditRegulationsSchema,
  auditSchema,
  auditsCatalog,
  createAuditRequestSchema,
  leadCandidatesSchema,
  setAuditRegulationsRequestSchema,
} from './index.ts';

describe('audits contracts', () => {
  it('lists the same audit types and participant roles as the domain', () => {
    expect(auditSchema.shape.type.options).toEqual([...auditTypes]);
    expect(auditParticipantRoleSchema.options).toEqual([...auditParticipantRoles]);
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

  it('accepts up to the domain limit of distinct, well-formed norm codes', () => {
    const codes = (n: number) => Array.from({ length: n }, (_, i) => `LEY-${String(i + 1)}-2000`);
    const parses = (value: unknown) => setAuditRegulationsRequestSchema.safeParse(value).success;

    expect(parses({ codes: codes(maxRegulationsPerAudit) })).toBe(true);
    expect(parses({ codes: codes(maxRegulationsPerAudit + 1) })).toBe(false);
    expect(parses({ codes: [] })).toBe(true);
    expect(parses({ codes: ['LEY-87-1993', 'LEY-87-1993'] })).toBe(false);
    expect(parses({ codes: ['ley 87'] })).toBe(false);
    expect(
      auditRegulationsSchema.parse({
        selected: ['LEY-87-1993'],
        available: [{ code: 'LEY-87-1993', title: 'Ley 87 de 1993' }],
      }),
    ).toEqual({
      selected: ['LEY-87-1993'],
      available: [{ code: 'LEY-87-1993', title: 'Ley 87 de 1993' }],
    });
  });
});
