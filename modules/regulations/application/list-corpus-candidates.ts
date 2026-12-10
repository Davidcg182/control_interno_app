import type { CorpusCandidate, CorpusRepository } from './ports.ts';

export function listCorpusCandidates(deps: {
  corpus: CorpusRepository;
}): Promise<CorpusCandidate[]> {
  return deps.corpus.listCandidates();
}
