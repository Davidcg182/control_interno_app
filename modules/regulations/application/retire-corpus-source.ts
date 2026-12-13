import { err, ok, type Result } from '@app/kernel/result';
import { checkRetirement, type RetirementError } from '../domain/retirement.ts';
import type { CorpusRepository } from './ports.ts';

export interface RetireCorpusSourceInput {
  code: string;
  retiredFrom: string;
  retiredBy: string;
  note: string;
}

// From retiredFrom on, the norm is neither searched nor offered to choose; reports issued before
// keep their citations, because nothing is deleted.
export async function retireCorpusSource(
  deps: { corpus: CorpusRepository },
  input: RetireCorpusSourceInput,
): Promise<
  Result<
    { code: string; retiredFrom: string; created: boolean },
    RetirementError | 'source_not_found'
  >
> {
  const source = await deps.corpus.findSource(input.code);
  if (!source) return err('source_not_found');
  const checked = checkRetirement(
    await deps.corpus.listApprovals(source.id),
    await deps.corpus.listRetirements(source.id),
    {
      sourceId: source.id,
      retiredFrom: input.retiredFrom,
      retiredBy: input.retiredBy,
      note: input.note,
    },
  );
  if (!checked.ok) return checked;
  const { status, retirement } = checked.value;
  if (status === 'new') await deps.corpus.saveRetirement(retirement);
  return ok({ code: source.code, retiredFrom: retirement.retiredFrom, created: status === 'new' });
}
