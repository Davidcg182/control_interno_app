import { err, ok, type Result } from '@app/kernel/result';
import { createCorpusSource, type CorpusSourceError } from '../domain/corpus-source.ts';
import type { RegulationsActor } from './actor.ts';
import type {
  CorpusRepository,
  RegulationsAccessPolicy,
  RegulationsActivityLog,
  SourceFetcher,
} from './ports.ts';
import { recordActivity } from './record-activity.ts';

export interface AddCorpusSourceInput {
  actor: RegulationsActor;
  sourceId: string;
  code: string;
  title: string;
  kind: string;
  url: string;
  articlePrefixes?: readonly string[];
  compilesInto?: string;
  correlationId?: string;
}

// Idempotent by sourceId (the one reserved by the idempotency key). A code already registered is
// refused, never overwritten: another URL or scope would silently change what its versions mean.
export async function addCorpusSource(
  deps: {
    corpus: CorpusRepository;
    fetcher: SourceFetcher;
    activityLog: RegulationsActivityLog;
    policy: RegulationsAccessPolicy;
  },
  input: AddCorpusSourceInput,
): Promise<
  Result<
    { sourceId: string },
    | CorpusSourceError
    | 'forbidden'
    | 'source_host_not_allowed'
    | 'unknown_compiles_into'
    | 'source_already_registered'
  >
> {
  const { actor, sourceId, correlationId } = input;
  if (!deps.policy.can(actor, 'regulations:source:create')) return err('forbidden');
  const source = createCorpusSource({ ...input, id: sourceId });
  if (!source.ok) return source;
  if (!deps.fetcher.isAllowed(source.value.url)) return err('source_host_not_allowed');
  const { compilesInto } = source.value;
  if (compilesInto && !(await deps.corpus.findSource(compilesInto))) {
    return err('unknown_compiles_into');
  }
  if (!(await deps.corpus.saveSource(source.value))) {
    const existing = await deps.corpus.findSource(source.value.code);
    if (existing?.id !== sourceId) return err('source_already_registered');
  }
  await recordActivity(deps.activityLog, actor, {
    id: sourceId,
    action: 'regulations:source:added',
    subject: { type: 'corpus_source', id: sourceId },
    correlationId,
  });
  return ok({ sourceId });
}
