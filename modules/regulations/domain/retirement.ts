import { err, ok, type Result } from '@app/kernel/result';
import { isCalendarDate } from './calendar-date.ts';
import { isNote, isSignature } from './signature.ts';

// A source that stops applying from a date: nothing is deleted, so the reports issued before it
// still find what they cited. A later approval or registration makes the source effective again.
export interface Retirement {
  readonly sourceId: string;
  readonly retiredFrom: string;
  readonly retiredBy: string;
  // Missing in what was signed by command, before its author had an account.
  readonly retiredByUserId?: string;
  readonly note: string;
}

export type EffectiveState<T> =
  | { status: 'effective'; value: T }
  | { status: 'retired'; retiredFrom: string }
  | { status: 'none' };

// The last event on or before asOf decides: an approval (or registration) makes its version
// effective, a retirement leaves nothing. Dates never tie (checkApproval and checkRetirement).
export function effectiveAt<T extends { readonly effectiveFrom: string }>(
  entries: readonly T[],
  retirements: readonly Pick<Retirement, 'retiredFrom'>[],
  asOf: string,
): EffectiveState<T> {
  const entry = entries
    .filter((e) => e.effectiveFrom <= asOf)
    .reduce<T | undefined>(
      (best, e) => (!best || e.effectiveFrom > best.effectiveFrom ? e : best),
      undefined,
    );
  const retiredFrom = retirements
    .map((r) => r.retiredFrom)
    .filter((date) => date <= asOf)
    .reduce<string | undefined>((best, date) => (!best || date > best ? date : best), undefined);
  if (retiredFrom && (!entry || retiredFrom > entry.effectiveFrom)) {
    return { status: 'retired', retiredFrom };
  }
  return entry ? { status: 'effective', value: entry } : { status: 'none' };
}

export type RetirementError =
  | 'invalid_retired_from'
  | 'invalid_retired_by'
  | 'invalid_note'
  | 'nothing_to_retire'
  | 'already_retired'
  | 'retired_from_not_after_current';

export type RetirementCheck<T extends Retirement = Retirement> = {
  status: 'new' | 'repeated';
  retirement: T;
};

// Same rule as approvals: the past is never rewritten, so a retirement takes effect after every
// event of its source, and retiring twice in a row is refused unless it is the same retirement.
export function checkRetirement<T extends Retirement>(
  entries: readonly { readonly effectiveFrom: string }[],
  retirements: readonly T[],
  requested: T,
): Result<RetirementCheck<T>, RetirementError> {
  if (!isCalendarDate(requested.retiredFrom)) return err('invalid_retired_from');
  const retiredBy = requested.retiredBy.trim();
  if (!isSignature(retiredBy)) return err('invalid_retired_by');
  const note = requested.note.trim();
  if (!isNote(note)) return err('invalid_note');
  if (entries.length === 0) return err('nothing_to_retire');
  const lastEntry = entries.reduce((max, e) => (e.effectiveFrom > max ? e.effectiveFrom : max), '');
  const lastRetirement = retirements.reduce<T | undefined>(
    (max, r) => (!max || r.retiredFrom > max.retiredFrom ? r : max),
    undefined,
  );
  if (lastRetirement && lastRetirement.retiredFrom > lastEntry) {
    return lastRetirement.retiredFrom === requested.retiredFrom
      ? ok({ status: 'repeated', retirement: lastRetirement })
      : err('already_retired');
  }
  if (requested.retiredFrom <= lastEntry) return err('retired_from_not_after_current');
  return ok({ status: 'new', retirement: { ...requested, retiredBy, note } });
}
