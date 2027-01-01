import { err, ok, type Result } from '@app/kernel/result';
import { isCalendarDate } from '../domain/calendar-date.ts';
import type { CorpusSourceKind } from '../domain/corpus-source.ts';
import type { CorpusRepository } from './ports.ts';

export interface RegulationSummary {
  code: string;
  title: string;
  kind: CorpusSourceKind;
  // The text in force on the date.
  versionId: string;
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
      .map(({ code, title, kind, versionId }) => ({ code, title, kind, versionId }))
      .sort((a, b) => a.code.localeCompare(b.code)),
  );
}
