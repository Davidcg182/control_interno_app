import { err, ok, type Result } from '@app/kernel/result';
import type { RegulationsActor } from './actor.ts';
import { pick } from './pick.ts';
import type { CorpusRepository, EffectiveSource, RegulationsAccessPolicy } from './ports.ts';

export type RegulationInForce = Pick<
  EffectiveSource,
  'code' | 'title' | 'kind' | 'url' | 'articlePrefixes' | 'effectiveFrom' | 'officialVersion'
>;

// What the assistant can cite today, by code. Who approved each norm and why stays with the
// operator.
export async function listRegulationsInForce(
  deps: { corpus: CorpusRepository; policy: RegulationsAccessPolicy; today: () => string },
  input: { actor: RegulationsActor },
): Promise<Result<RegulationInForce[], 'forbidden'>> {
  if (!deps.policy.can(input.actor, 'regulations:access')) return err('forbidden');
  const sources = await deps.corpus.listEffectiveSources({ asOf: deps.today() });
  return ok(
    sources
      .map((source) =>
        pick(
          source,
          'code',
          'title',
          'kind',
          'url',
          'articlePrefixes',
          'effectiveFrom',
          'officialVersion',
        ),
      )
      .sort((a, b) => a.code.localeCompare(b.code)),
  );
}
