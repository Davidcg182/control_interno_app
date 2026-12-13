import { err, ok, type Result } from '@app/kernel/result';

// The national norms an audit is checked against; the entity's own documents always take part.
export const maxRegulationsPerAudit = 50;

export interface AuditRegulationSelection {
  readonly auditId: string;
  readonly codes: readonly string[];
}

export function selectRegulations(
  auditId: string,
  codes: readonly string[],
): Result<AuditRegulationSelection, 'too_many_codes'> {
  const unique = [...new Set(codes)].sort();
  if (unique.length > maxRegulationsPerAudit) return err('too_many_codes');
  return ok({ auditId, codes: unique });
}

export const sameSelection = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((code, i) => code === b[i]);
