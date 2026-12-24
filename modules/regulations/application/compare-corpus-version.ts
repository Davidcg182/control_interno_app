import { isUuid } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import type { CorpusVersion } from '../domain/corpus-version.ts';
import { compareVersions, type UnitComparison } from '../domain/version-comparison.ts';
import type { RegulationsActor } from './actor.ts';
import { pick } from './pick.ts';
import type { CorpusRepository, RegulationsAccessPolicy } from './ports.ts';

export interface CorpusVersionComparison {
  source: { code: string; title: string; url: string };
  version: { versionId: string; status: 'candidate' | 'approved' | 'dismissed' } & Pick<
    CorpusVersion,
    | 'retrievedAt'
    | 'publisherUpdatedOn'
    | 'officialVersion'
    | 'sourceFile'
    | 'pageCount'
    | 'articleCount'
    | 'articlePrefixes'
  >;
  base?: { versionId: string; effectiveFrom: string } & Pick<CorpusVersion, 'articlePrefixes'>;
  units: UnitComparison[];
}

// What approving the version changes: against the last approved one of its source, which is the
// effective one unless another is already scheduled, because a new approval always goes after it.
export async function compareCorpusVersion(
  deps: { corpus: CorpusRepository; policy: RegulationsAccessPolicy },
  input: { actor: RegulationsActor; versionId: string },
): Promise<Result<CorpusVersionComparison, 'forbidden' | 'version_not_found'>> {
  const { corpus } = deps;
  if (!deps.policy.can(input.actor, 'regulations:source:read')) return err('forbidden');
  const version = isUuid(input.versionId) ? await corpus.findVersion(input.versionId) : null;
  const source = version && (await corpus.findSource(version.sourceCode));
  if (!version || !source) return err('version_not_found');
  const [approvals, dismissal] = await Promise.all([
    corpus.listApprovals(version.sourceId),
    corpus.findDismissal(version.id),
  ]);
  const own = approvals.find((a) => a.versionId === version.id);
  const base = approvals.filter((a) => !own || a.effectiveFrom < own.effectiveFrom).at(-1);
  const [baseVersion, before, after] = await Promise.all([
    base ? corpus.findVersion(base.versionId) : null,
    base ? corpus.listChunks(base.versionId) : [],
    corpus.listChunks(version.id),
  ]);
  return ok({
    source: pick(source, 'code', 'title', 'url'),
    version: {
      versionId: version.id,
      status: own ? 'approved' : dismissal ? 'dismissed' : 'candidate',
      ...pick(
        version,
        'retrievedAt',
        'publisherUpdatedOn',
        'officialVersion',
        'sourceFile',
        'pageCount',
        'articleCount',
        'articlePrefixes',
      ),
    },
    ...(base && baseVersion
      ? {
          base: {
            ...pick(base, 'versionId', 'effectiveFrom'),
            ...pick(baseVersion, 'articlePrefixes'),
          },
        }
      : {}),
    units: compareVersions(before, after),
  });
}
