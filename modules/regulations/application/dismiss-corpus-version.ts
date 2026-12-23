import { isUuid } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { checkDismissal, type DismissalError } from '../domain/corpus-version.ts';
import type { RegulationsActor } from './actor.ts';
import { decide } from './decide.ts';
import type { CorpusRepository, RegulationsAccessPolicy, RegulationsActivityLog } from './ports.ts';
import { recordActivity } from './record-activity.ts';

export interface DismissCorpusVersionInput {
  actor: RegulationsActor;
  versionId: string;
  note: string;
  correlationId?: string;
}

// The candidate stays stored with its reason, and loading its text again gives a new candidate.
export async function dismissCorpusVersion(
  deps: {
    corpus: CorpusRepository;
    activityLog: RegulationsActivityLog;
    policy: RegulationsAccessPolicy;
  },
  input: DismissCorpusVersionInput,
): Promise<
  Result<
    { versionId: string; sourceCode: string },
    DismissalError | 'forbidden' | 'version_not_found'
  >
> {
  const { actor, correlationId } = input;
  if (!deps.policy.can(actor, 'regulations:version:dismiss')) return err('forbidden');
  const version = isUuid(input.versionId) ? await deps.corpus.findVersion(input.versionId) : null;
  if (!version) return err('version_not_found');
  const decided = await decide(
    async () =>
      checkDismissal(
        {
          approvals: await deps.corpus.listApprovals(version.sourceId),
          dismissal: await deps.corpus.findDismissal(version.id),
        },
        {
          versionId: version.id,
          sourceId: version.sourceId,
          dismissedBy: actor.displayName,
          dismissedByUserId: actor.userId,
          note: input.note,
        },
      ),
    ({ dismissal }) => deps.corpus.saveDismissal(dismissal),
  );
  if (!decided.ok) return decided;
  if (decided.value.dismissal.dismissedByUserId === actor.userId) {
    await recordActivity(deps.activityLog, actor, {
      id: version.id,
      action: 'regulations:version:dismissed',
      subject: { type: 'corpus_version', id: version.id },
      correlationId,
    });
  }
  return ok({ versionId: version.id, sourceCode: version.sourceCode });
}
