import { err, ok, type Result } from '@app/kernel/result';
import { checkRetirement, type RetirementError } from '../domain/retirement.ts';
import type { RegulationsActor } from './actor.ts';
import { decide } from './decide.ts';
import type { CorpusRepository, RegulationsAccessPolicy, RegulationsActivityLog } from './ports.ts';
import { recordActivity } from './record-activity.ts';

export interface RetireCorpusSourceInput {
  actor: RegulationsActor;
  // The activity entry's id: a source can be retired more than once over the years.
  retirementId: string;
  code: string;
  retiredFrom: string;
  note: string;
  correlationId?: string;
}

// From retiredFrom on, the norm is neither searched nor offered to choose; reports issued before
// keep their citations, because nothing is deleted.
export async function retireCorpusSource(
  deps: {
    corpus: CorpusRepository;
    activityLog: RegulationsActivityLog;
    policy: RegulationsAccessPolicy;
  },
  input: RetireCorpusSourceInput,
): Promise<
  Result<{ code: string; retiredFrom: string }, RetirementError | 'forbidden' | 'source_not_found'>
> {
  const { actor, correlationId } = input;
  if (!deps.policy.can(actor, 'regulations:source:retire')) return err('forbidden');
  const source = await deps.corpus.findSource(input.code);
  if (!source) return err('source_not_found');
  const decided = await decide(
    async () =>
      checkRetirement(
        await deps.corpus.listApprovals(source.id),
        await deps.corpus.listRetirements(source.id),
        {
          sourceId: source.id,
          retiredFrom: input.retiredFrom,
          retiredBy: actor.displayName,
          retiredByUserId: actor.userId,
          note: input.note,
        },
      ),
    ({ retirement }) => deps.corpus.saveRetirement(retirement),
  );
  if (!decided.ok) return decided;
  const { retirement } = decided.value;
  if (retirement.retiredByUserId === actor.userId) {
    await recordActivity(deps.activityLog, actor, {
      id: input.retirementId,
      action: 'regulations:source:retired',
      subject: { type: 'corpus_source', id: source.id },
      correlationId,
    });
  }
  return ok({ code: source.code, retiredFrom: retirement.retiredFrom });
}
