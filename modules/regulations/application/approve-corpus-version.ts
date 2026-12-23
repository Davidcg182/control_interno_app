import { isUuid } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { type ApprovalError, checkApproval } from '../domain/corpus-version.ts';
import type { RegulationsActor } from './actor.ts';
import { decide } from './decide.ts';
import type { CorpusRepository, RegulationsAccessPolicy, RegulationsActivityLog } from './ports.ts';
import { recordActivity } from './record-activity.ts';

export interface ApproveCorpusVersionInput {
  actor: RegulationsActor;
  versionId: string;
  effectiveFrom: string;
  note: string;
  correlationId?: string;
}

// Only an approved version is searched, from its effective date on, and by every entity.
export async function approveCorpusVersion(
  deps: {
    corpus: CorpusRepository;
    activityLog: RegulationsActivityLog;
    policy: RegulationsAccessPolicy;
  },
  input: ApproveCorpusVersionInput,
): Promise<
  Result<
    { versionId: string; sourceCode: string; effectiveFrom: string },
    ApprovalError | 'forbidden' | 'version_not_found'
  >
> {
  const { actor, correlationId } = input;
  if (!deps.policy.can(actor, 'regulations:version:approve')) return err('forbidden');
  // A malformed id cannot name a version; checked here so the store never receives it.
  const version = isUuid(input.versionId) ? await deps.corpus.findVersion(input.versionId) : null;
  if (!version) return err('version_not_found');
  const decided = await decide(
    async () =>
      checkApproval(
        {
          approvals: await deps.corpus.listApprovals(version.sourceId),
          retirements: await deps.corpus.listRetirements(version.sourceId),
          dismissal: await deps.corpus.findDismissal(version.id),
        },
        {
          versionId: version.id,
          sourceId: version.sourceId,
          effectiveFrom: input.effectiveFrom,
          approvedBy: actor.displayName,
          approvedByUserId: actor.userId,
          note: input.note,
        },
      ),
    ({ approval }) => deps.corpus.saveApproval(approval),
  );
  if (!decided.ok) return decided;
  const { approval } = decided.value;
  // Repeating someone else's approval answers it, and never signs it with this name.
  if (approval.approvedByUserId === actor.userId) {
    await recordActivity(deps.activityLog, actor, {
      id: version.id,
      action: 'regulations:version:approved',
      subject: { type: 'corpus_version', id: version.id },
      correlationId,
    });
  }
  return ok({
    versionId: version.id,
    sourceCode: version.sourceCode,
    effectiveFrom: approval.effectiveFrom,
  });
}
