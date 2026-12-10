import { err, ok, type Result } from '@app/kernel/result';
import { isCalendarDate } from './calendar-date.ts';

// Immutable: a new text is a new version; the previous one stays to reproduce past reports.
export interface CorpusVersion {
  readonly id: string;
  readonly sourceId: string;
  readonly sourceCode: string;
  readonly contentSha256: string;
  readonly rawSha256: string;
  readonly rawObjectKey: string;
  readonly retrievedAt: string;
  readonly publisherUpdatedOn?: string;
  readonly articleCount: number;
}

export interface CorpusVersionApproval {
  readonly versionId: string;
  readonly sourceId: string;
  readonly effectiveFrom: string;
  readonly approvedBy: string;
  readonly note: string;
}

export type ApprovalError =
  | 'invalid_effective_date'
  | 'invalid_approved_by'
  | 'invalid_note'
  | 'already_approved'
  | 'effective_from_not_after_current';

export const rawObjectKey = (sourceCode: string, rawSha256: string): string =>
  `regulations/${sourceCode}/${rawSha256}.html`;

// Effective on a date = the approved version with the greatest effective date on or before it.
export function effectiveVersionAt(
  approvals: readonly CorpusVersionApproval[],
  asOf: string,
): CorpusVersionApproval | undefined {
  return approvals
    .filter((a) => a.effectiveFrom <= asOf)
    .reduce<CorpusVersionApproval | undefined>(
      (best, a) => (!best || a.effectiveFrom > best.effectiveFrom ? a : best),
      undefined,
    );
}

export type ApprovalCheck =
  | { status: 'new'; approval: CorpusVersionApproval }
  | { status: 'repeated'; approval: CorpusVersionApproval };

// The past of issued reports is never rewritten: a new approval must take effect after every
// approval of its source. Repeating the same approval returns the one already stored.
export function checkApproval(
  sourceApprovals: readonly CorpusVersionApproval[],
  requested: CorpusVersionApproval,
): Result<ApprovalCheck, ApprovalError> {
  if (!isCalendarDate(requested.effectiveFrom)) return err('invalid_effective_date');
  const approvedBy = requested.approvedBy.trim();
  if (approvedBy.length < 1 || approvedBy.length > 100) return err('invalid_approved_by');
  const note = requested.note.trim();
  if (note.length < 1 || note.length > 500) return err('invalid_note');
  const existing = sourceApprovals.find((a) => a.versionId === requested.versionId);
  if (existing) {
    return existing.effectiveFrom === requested.effectiveFrom
      ? ok({ status: 'repeated', approval: existing })
      : err('already_approved');
  }
  if (sourceApprovals.some((a) => a.effectiveFrom >= requested.effectiveFrom)) {
    return err('effective_from_not_after_current');
  }
  return ok({ status: 'new', approval: { ...requested, approvedBy, note } });
}
