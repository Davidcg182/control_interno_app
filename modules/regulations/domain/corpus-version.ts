import { err, ok, type Result } from '@app/kernel/result';
import type { ArticlePrefixes } from './article-scope.ts';
import { isCalendarDate } from './calendar-date.ts';
import { checkPdfFileName, type PdfFileNameError } from './pdf-file-name.ts';
import { isNote, isSignature } from './signature.ts';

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
  // The scope it was loaded with, which may differ from its source's.
  readonly articlePrefixes: ArticlePrefixes;
  // Only a source loaded from a file (a guide): the version printed on it, its name and pages.
  readonly officialVersion?: string;
  readonly sourceFile?: string;
  readonly pageCount?: number;
}

export interface CorpusVersionApproval {
  readonly versionId: string;
  readonly sourceId: string;
  readonly effectiveFrom: string;
  readonly approvedBy: string;
  // Missing in the approvals signed with a free text, before the operator had an account.
  readonly approvedByUserId?: string;
  readonly note: string;
}

// The operator's refusal of a candidate: a fact about the version, as immutable as an approval.
export interface CorpusVersionDismissal {
  readonly versionId: string;
  readonly sourceId: string;
  readonly dismissedBy: string;
  readonly dismissedByUserId: string;
  readonly note: string;
}

export type ApprovalError =
  | 'invalid_effective_date'
  | 'invalid_approved_by'
  | 'invalid_note'
  | 'already_approved'
  | 'version_dismissed'
  | 'effective_from_not_after_current';

export const rawObjectKey = (
  sourceCode: string,
  rawSha256: string,
  extension: 'html' | 'pdf' = 'html',
): string => `regulations/${sourceCode}/${rawSha256}.${extension}`;

export type FileVersionError = 'invalid_official_version' | PdfFileNameError;

export function checkFileVersion(input: {
  officialVersion: string;
  sourceFile: string;
}): Result<{ officialVersion: string; sourceFile: string }, FileVersionError> {
  const officialVersion = input.officialVersion.trim();
  if (officialVersion.length < 1 || officialVersion.length > 10) {
    return err('invalid_official_version');
  }
  const sourceFile = checkPdfFileName(input.sourceFile);
  return sourceFile.ok ? ok({ officialVersion, sourceFile: sourceFile.value }) : sourceFile;
}

export const latestApproval = (
  approvals: readonly CorpusVersionApproval[],
): CorpusVersionApproval | undefined =>
  approvals.reduce<CorpusVersionApproval | undefined>(
    (last, a) => (!last || a.effectiveFrom > last.effectiveFrom ? a : last),
    undefined,
  );

export type ApprovalCheck =
  | { status: 'new'; approval: CorpusVersionApproval }
  | { status: 'repeated'; approval: CorpusVersionApproval };

// The past of issued reports is never rewritten: a new approval must take effect after every
// approval and retirement of its source. Repeating the same approval returns the one stored.
export function checkApproval(
  history: {
    readonly approvals: readonly CorpusVersionApproval[];
    readonly retirements: readonly { readonly retiredFrom: string }[];
    readonly dismissal: CorpusVersionDismissal | null;
  },
  requested: CorpusVersionApproval,
): Result<ApprovalCheck, ApprovalError> {
  if (!isCalendarDate(requested.effectiveFrom)) return err('invalid_effective_date');
  const approvedBy = requested.approvedBy.trim();
  if (!isSignature(approvedBy)) return err('invalid_approved_by');
  const note = requested.note.trim();
  if (!isNote(note)) return err('invalid_note');
  if (history.dismissal) return err('version_dismissed');
  const { approvals, retirements } = history;
  const existing = approvals.find((a) => a.versionId === requested.versionId);
  if (existing) {
    return existing.effectiveFrom === requested.effectiveFrom
      ? ok({ status: 'repeated', approval: existing })
      : err('already_approved');
  }
  if (
    approvals.some((a) => a.effectiveFrom >= requested.effectiveFrom) ||
    retirements.some((r) => r.retiredFrom >= requested.effectiveFrom)
  ) {
    return err('effective_from_not_after_current');
  }
  return ok({ status: 'new', approval: { ...requested, approvedBy, note } });
}

export type ReactivationError =
  | 'invalid_effective_date'
  | 'invalid_approved_by'
  | 'invalid_note'
  | 'not_retired'
  | 'effective_from_not_after_current';

// A retired source comes back with another approval of its last approved version, after the
// retirement: the history keeps both facts. Repeating it returns the one stored.
export function checkReactivation(
  history: {
    readonly approvals: readonly CorpusVersionApproval[];
    readonly retirements: readonly { readonly retiredFrom: string }[];
  },
  requested: Omit<CorpusVersionApproval, 'versionId'>,
): Result<ApprovalCheck, ReactivationError> {
  if (!isCalendarDate(requested.effectiveFrom)) return err('invalid_effective_date');
  const approvedBy = requested.approvedBy.trim();
  if (!isSignature(approvedBy)) return err('invalid_approved_by');
  const note = requested.note.trim();
  if (!isNote(note)) return err('invalid_note');
  const last = latestApproval(history.approvals);
  const retiredFrom = history.retirements.reduce(
    (max, r) => (r.retiredFrom > max ? r.retiredFrom : max),
    '',
  );
  if (!last) return err('not_retired');
  if (last.effectiveFrom > retiredFrom) {
    const isReactivation =
      history.approvals.filter((a) => a.versionId === last.versionId).length > 1;
    return isReactivation && last.effectiveFrom === requested.effectiveFrom
      ? ok({ status: 'repeated', approval: last })
      : err('not_retired');
  }
  if (requested.effectiveFrom <= retiredFrom) return err('effective_from_not_after_current');
  const { versionId } = last;
  return ok({ status: 'new', approval: { ...requested, versionId, approvedBy, note } });
}

export type DismissalError = 'invalid_note' | 'already_approved';

export interface DismissalCheck {
  readonly status: 'new' | 'repeated';
  readonly dismissal: CorpusVersionDismissal;
}

// Only a candidate can be dismissed. Repeating it returns the dismissal stored.
export function checkDismissal(
  history: {
    readonly approvals: readonly CorpusVersionApproval[];
    readonly dismissal: CorpusVersionDismissal | null;
  },
  requested: CorpusVersionDismissal,
): Result<DismissalCheck, DismissalError> {
  const note = requested.note.trim();
  if (!isNote(note)) return err('invalid_note');
  if (history.approvals.some((a) => a.versionId === requested.versionId)) {
    return err('already_approved');
  }
  if (history.dismissal) return ok({ status: 'repeated', dismissal: history.dismissal });
  return ok({ status: 'new', dismissal: { ...requested, note } });
}
