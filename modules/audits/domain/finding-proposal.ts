// The per-entity catalog of finding types (glossary) arrives in phase 1; until then this is the list.
export const findingTypes = [
  'nonconformity',
  'potential_nonconformity',
  'observation',
  'improvement_area',
  'good_practice',
  'improvement_opportunity',
] as const;
export type FindingType = (typeof findingTypes)[number];

export const findingProposalOutcomes = ['finding', 'no_finding', 'no_source'] as const;
export type FindingProposalOutcome = (typeof findingProposalOutcomes)[number];

export interface ProposalCitation {
  chunkId: string;
  // Literal text of the chunk.
  quote: string;
}

export interface ProposalSection {
  text: string;
  citations: ProposalCitation[];
}

export type FindingProposal =
  | {
      outcome: 'finding';
      title: string;
      findingType: FindingType;
      condition: ProposalSection;
      criterion: ProposalSection;
      cause?: string;
      effect?: string;
    }
  | { outcome: 'no_finding'; reason: string; citations: ProposalCitation[] }
  | { outcome: 'no_source'; missingFact: string; reason: string; citations: ProposalCitation[] };
