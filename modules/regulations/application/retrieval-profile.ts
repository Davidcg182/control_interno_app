// What the search ran with, versioned: a change of model, corpus or threshold is a new profile,
// and every answer carries the id so a report can tell how its sources were found.
export interface CorpusRetrievalProfile {
  readonly id: string;
  readonly model: string;
  readonly dimensions: number;
  readonly minSimilarity: number;
  readonly k: number;
  readonly calibratedOn: string;
}

// Threshold from `pnpm evaluation:retrieval --entity` on the five base norms, the DAFP Guide and the
// entity's procedures and statute (keep-answered); how to recalibrate: evaluation/retrieval/README.md.
export const corpusRetrievalProfile: CorpusRetrievalProfile = {
  id: 'regulations-gemini2-768-f0-14',
  model: 'gemini-embedding-2',
  dimensions: 768,
  minSimilarity: 0.764,
  k: 5,
  calibratedOn: '2026-12-13',
};
