import { err, ok, type Result } from '@app/kernel/result';
import { type ApprovalError, checkApproval } from '../domain/corpus-version.ts';
import type { CorpusRepository } from './ports.ts';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ApproveCorpusVersionInput {
  versionId: string;
  effectiveFrom: string;
  approvedBy: string;
  note: string;
}

// Only an approved version is searched, from its effective date on. The approval row is the
// record of who approved and why until F0-12 brings the operator account and its activity log.
export async function approveCorpusVersion(
  deps: { corpus: CorpusRepository },
  input: ApproveCorpusVersionInput,
): Promise<
  Result<
    { versionId: string; sourceCode: string; effectiveFrom: string; created: boolean },
    ApprovalError | 'version_not_found'
  >
> {
  // A malformed id cannot name a version; checked here so the store never receives it.
  const version = uuid.test(input.versionId)
    ? await deps.corpus.findVersion(input.versionId)
    : null;
  if (!version) return err('version_not_found');
  const checked = checkApproval(await deps.corpus.listApprovals(version.sourceId), {
    ...input,
    sourceId: version.sourceId,
  });
  if (!checked.ok) return checked;
  const { approval, status } = checked.value;
  if (status === 'new') await deps.corpus.saveApproval(approval);
  return ok({
    versionId: version.id,
    sourceCode: version.sourceCode,
    effectiveFrom: approval.effectiveFrom,
    created: status === 'new',
  });
}
