import { err, ok, type Result } from '@app/kernel/result';
import { checkReactivation, type ReactivationError } from '../domain/corpus-version.ts';
import type { RegulationsActor } from './actor.ts';
import { decide } from './decide.ts';
import type { CorpusRepository, RegulationsAccessPolicy, RegulationsActivityLog } from './ports.ts';
import { recordActivity } from './record-activity.ts';

export interface ReactivateCorpusSourceInput {
  actor: RegulationsActor;
  // The activity entry's id: a source can be reactivated more than once over the years.
  reactivationId: string;
  code: string;
  effectiveFrom: string;
  note: string;
  correlationId?: string;
}

// Undoes a retirement from a later date with the text already loaded: nothing is downloaded.
export async function reactivateCorpusSource(
  deps: {
    corpus: CorpusRepository;
    activityLog: RegulationsActivityLog;
    policy: RegulationsAccessPolicy;
  },
  input: ReactivateCorpusSourceInput,
): Promise<
  Result<
    { code: string; effectiveFrom: string },
    ReactivationError | 'forbidden' | 'source_not_found'
  >
> {
  const { actor, correlationId } = input;
  if (!deps.policy.can(actor, 'regulations:source:reactivate')) return err('forbidden');
  const source = await deps.corpus.findSource(input.code);
  if (!source) return err('source_not_found');
  const decided = await decide(
    async () =>
      checkReactivation(
        {
          approvals: await deps.corpus.listApprovals(source.id),
          retirements: await deps.corpus.listRetirements(source.id),
        },
        {
          sourceId: source.id,
          effectiveFrom: input.effectiveFrom,
          approvedBy: actor.displayName,
          approvedByUserId: actor.userId,
          note: input.note,
        },
      ),
    ({ approval }) => deps.corpus.saveReactivation(approval),
  );
  if (!decided.ok) return decided;
  const { approval } = decided.value;
  if (approval.approvedByUserId === actor.userId) {
    await recordActivity(deps.activityLog, actor, {
      id: input.reactivationId,
      action: 'regulations:source:reactivated',
      subject: { type: 'corpus_source', id: source.id },
      correlationId,
    });
  }
  return ok({ code: source.code, effectiveFrom: approval.effectiveFrom });
}
