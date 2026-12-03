import { describe, expect, it } from 'vitest';
import { auditParticipantRoles } from '../domain/audit-participant.ts';
import { auditTypes } from '../domain/audit.ts';
import { auditSchema, createAuditRequestSchema } from './index.ts';

describe('audits contracts', () => {
  it('lists the same audit types and participant roles as the domain', () => {
    expect(auditSchema.shape.type.options).toEqual([...auditTypes]);
    expect(auditSchema.shape.role.options).toEqual([...auditParticipantRoles]);
  });

  it('trims the title before checking its length', () => {
    expect(createAuditRequestSchema.safeParse({ title: '  ab  ' }).success).toBe(false);
    expect(createAuditRequestSchema.parse({ title: '  abc  ' })).toEqual({ title: 'abc' });
  });
});
