import { err, ok, type Result } from '@app/kernel/result';
import type { CorpusSource } from '../domain/corpus-source.ts';
import type { CorpusVersionApproval } from '../domain/corpus-version.ts';
import { isInterrupted, type RegulationIngestion } from '../domain/regulation-ingestion.ts';
import { effectiveAt, type Retirement } from '../domain/retirement.ts';
import type { RegulationsActor } from './actor.ts';
import { pick } from './pick.ts';
import type {
  CorpusCandidate,
  CorpusRepository,
  RegulationIngestionRepository,
  RegulationsAccessPolicy,
} from './ports.ts';

export type CorpusSourceState =
  | { status: 'effective' | 'scheduled'; versionId: string; effectiveFrom: string }
  | { status: 'retired'; retiredFrom: string }
  | { status: 'none' };

export interface CorpusSourceOverview {
  code: string;
  title: string;
  kind: CorpusSource['kind'];
  url: string;
  // Of the last version nobody dismissed: what a new load would bring.
  articlePrefixes: readonly string[];
  compilesInto?: string;
  state: CorpusSourceState;
  approvals: Pick<CorpusVersionApproval, 'versionId' | 'effectiveFrom' | 'approvedBy' | 'note'>[];
  retirements: Pick<Retirement, 'retiredFrom' | 'retiredBy' | 'note'>[];
  candidates: Omit<CorpusCandidate, 'sourceCode' | 'sourceTitle' | 'contentSha256'>[];
  lastIngestion?: Pick<
    RegulationIngestion,
    'id' | 'status' | 'failure' | 'missingArticles' | 'versionId' | 'startedAt' | 'finishedAt'
  >;
  // Of a guide: what to compare with the version its official page offers.
  loadedOfficialVersion?: string;
}

// Everything the operator decides on, by source. Few sources, so each one asks for its history.
export async function getCorpusOverview(
  deps: {
    corpus: CorpusRepository;
    ingestions: RegulationIngestionRepository;
    policy: RegulationsAccessPolicy;
    now: () => Date;
    today: () => string;
  },
  input: { actor: RegulationsActor },
): Promise<Result<CorpusSourceOverview[], 'forbidden'>> {
  const { actor } = input;
  const asOf = deps.today();
  if (!deps.policy.can(actor, 'regulations:source:read')) return err('forbidden');
  const [sources, candidates, ingestions] = await Promise.all([
    deps.corpus.listSources(),
    deps.corpus.listCandidates(),
    deps.ingestions.latestBySource(actor.entityId),
  ]);
  const overviews = await Promise.all(
    sources.map(async (source): Promise<CorpusSourceOverview> => {
      const [approvals, retirements, latest] = await Promise.all([
        deps.corpus.listApprovals(source.id),
        deps.corpus.listRetirements(source.id),
        deps.corpus.findLatestVersion(source.id),
      ]);
      const ingestion = ingestions.find((i) => i.sourceId === source.id);
      return {
        ...pick(source, 'code', 'title', 'kind', 'url', 'compilesInto'),
        articlePrefixes: (latest ?? source).articlePrefixes,
        state: stateAt(approvals, retirements, asOf),
        approvals: approvals.map((a) =>
          pick(a, 'versionId', 'effectiveFrom', 'approvedBy', 'note'),
        ),
        retirements: retirements.map((r) => pick(r, 'retiredFrom', 'retiredBy', 'note')),
        candidates: candidates
          .filter((c) => c.sourceCode === source.code)
          .map((c) =>
            pick(
              c,
              'versionId',
              'retrievedAt',
              'publisherUpdatedOn',
              'officialVersion',
              'sourceFile',
              'pageCount',
              'articleCount',
              'chunkCount',
              'indexableCount',
            ),
          ),
        ...(ingestion ? { lastIngestion: ingestionView(ingestion, deps.now()) } : {}),
        ...(latest?.officialVersion ? { loadedOfficialVersion: latest.officialVersion } : {}),
      };
    }),
  );
  return ok(overviews.sort((a, b) => (a.code < b.code ? -1 : 1)));
}

function stateAt(
  approvals: readonly CorpusVersionApproval[],
  retirements: readonly Retirement[],
  asOf: string,
): CorpusSourceState {
  const state = effectiveAt(approvals, retirements, asOf);
  if (state.status === 'retired') return state;
  const approval = state.status === 'effective' ? state.value : approvals[0];
  if (!approval) return { status: 'none' };
  const { versionId, effectiveFrom } = approval;
  return {
    status: state.status === 'effective' ? 'effective' : 'scheduled',
    versionId,
    effectiveFrom,
  };
}

// An ingestion whose process died never closes itself: it is shown as what it is, and the next
// request closes it for real.
function ingestionView(
  ingestion: RegulationIngestion,
  now: Date,
): NonNullable<CorpusSourceOverview['lastIngestion']> {
  if (isInterrupted(ingestion, now)) {
    return {
      ...pick(ingestion, 'id', 'startedAt'),
      status: 'failed',
      failure: 'interrupted',
    };
  }
  return pick(
    ingestion,
    'id',
    'status',
    'failure',
    'missingArticles',
    'versionId',
    'startedAt',
    'finishedAt',
  );
}
