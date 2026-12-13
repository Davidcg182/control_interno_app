import { err, ok, type Result } from '@app/kernel/result';
import { isCalendarDate } from '../domain/calendar-date.ts';
import type { CorpusSourceKind } from '../domain/corpus-source.ts';
import type { CorpusRepository } from './ports.ts';

export interface RegulationSummary {
  code: string;
  title: string;
  kind: CorpusSourceKind;
}

// The national norms an audit may choose on a date: effective, not retired, by code.
export async function listAvailableRegulations(
  deps: { corpus: CorpusRepository },
  input: { asOf: string },
): Promise<Result<RegulationSummary[], 'invalid_as_of'>> {
  if (!isCalendarDate(input.asOf)) return err('invalid_as_of');
  const sources = await deps.corpus.listEffectiveSources({ asOf: input.asOf });
  return ok(
    sources
      .map(({ code, title, kind }) => ({ code, title, kind }))
      .sort((a, b) => a.code.localeCompare(b.code)),
  );
}
