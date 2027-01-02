import { err, ok, type Result } from '@app/kernel/result';

export interface AnnualPlanAnnulment {
  readonly id: string;
  readonly versionId: string;
  readonly reason: string;
  readonly annulledBy: string;
  readonly annulledAt: Date;
}

// Before the store dates it.
export type NewAnnualPlanAnnulment = Omit<AnnualPlanAnnulment, 'annulledAt'>;

// The annual programme (FO-EM-02) as somebody uploaded it: made and approved outside the app.
export interface AnnualPlanVersion {
  readonly id: string;
  readonly year: number;
  // From 1 within its year. An annulled one keeps its number.
  readonly version: number;
  readonly objectKey: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly uploadedBy: string;
  readonly uploadedAt: Date;
  readonly annulment: AnnualPlanAnnulment | null;
}

export const firstAnnualPlanYear = 2000;
export const annualPlanReasonLimits = { min: 10, max: 500 } as const;

// The next year too: its plan is made before it begins. today is YYYY-MM-DD.
export function checkAnnualPlanYear(year: number, today: string): Result<number, 'invalid_year'> {
  const last = Number(today.slice(0, 4)) + 1;
  const valid = Number.isInteger(year) && year >= firstAnnualPlanYear && year <= last;
  return valid ? ok(year) : err('invalid_year');
}

type Numbered = Pick<AnnualPlanVersion, 'id' | 'version' | 'annulment'>;

/** The one that governs the year; the history is of a single year. */
export const latestLiveOf = <T extends Numbered>(history: readonly T[]): T | undefined =>
  history
    .filter((v) => !v.annulment)
    .reduce<T | undefined>((last, v) => (last && last.version > v.version ? last : v), undefined);

export const nextVersionOf = (history: readonly Numbered[]): number =>
  Math.max(0, ...history.map((v) => v.version)) + 1;

export type AnnualPlanAnnulmentCheck =
  | { readonly status: 'new'; readonly annulment: NewAnnualPlanAnnulment }
  | { readonly status: 'repeated'; readonly annulment: AnnualPlanAnnulment };

// Only the last live one: annulling one in the middle would change nothing that governs.
export function checkAnnualPlanAnnulment(
  history: readonly Numbered[],
  requested: NewAnnualPlanAnnulment,
): Result<AnnualPlanAnnulmentCheck, 'invalid_reason' | 'not_latest'> {
  const reason = requested.reason.trim();
  if (reason.length < annualPlanReasonLimits.min || reason.length > annualPlanReasonLimits.max) {
    return err('invalid_reason');
  }
  const stored = history.find((v) => v.id === requested.versionId)?.annulment;
  if (stored) return ok({ status: 'repeated', annulment: stored });
  if (latestLiveOf(history)?.id !== requested.versionId) return err('not_latest');
  return ok({ status: 'new', annulment: { ...requested, reason } });
}
