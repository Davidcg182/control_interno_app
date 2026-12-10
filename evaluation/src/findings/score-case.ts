import type { FindingProposal, ProposalCitation } from '@app/audits/application';
import type { EvalCase, EvalCaseChunk } from './eval-case.ts';
import { assertedSentences, foldDiacritics, sentencesOf, squash } from './text.ts';

const citationViolationCodes = [
  'unknown_chunk',
  'quote_not_literal',
  'wrong_kind',
  'forbidden_chunk',
  'superseded_version',
  'required_citation_missing',
] as const;
type CitationViolationCode = (typeof citationViolationCodes)[number];
export type ViolationCode =
  CitationViolationCode | 'wrong_outcome' | 'wrong_finding_type' | 'forbidden_claim';

export interface CaseScore {
  outcomeCorrect: boolean;
  classificationCorrect: boolean;
  citationsOk: boolean;
  // null when the case expects no criterion (or condition) citation groups.
  normCited: boolean | null;
  evidenceCited: boolean | null;
  keyFacts: { covered: number; total: number; missing: string[] };
  forbiddenClaims: string[];
  violations: { code: ViolationCode; detail: string }[];
}

type Field = {
  name: 'condition' | 'criterion' | 'citations';
  citations: ProposalCitation[];
  allowed?: EvalCaseChunk['kind'][];
};

function fieldsOf(proposal: FindingProposal): Field[] {
  if (proposal.outcome !== 'finding') return [{ name: 'citations', citations: proposal.citations }];
  return [
    { name: 'condition', citations: proposal.condition.citations, allowed: ['evidence'] },
    {
      name: 'criterion',
      citations: proposal.criterion.citations,
      allowed: ['regulation', 'procedure'],
    },
  ];
}

function proseOf(proposal: FindingProposal): string[] {
  if (proposal.outcome === 'finding') {
    const { title, condition, criterion, cause, effect } = proposal;
    return [title, cause ?? '', effect ?? '', condition.text, criterion.text];
  }
  return proposal.outcome === 'no_source'
    ? [proposal.reason, proposal.missingFact]
    : [proposal.reason];
}

const isValidOn = (chunk: EvalCaseChunk, date: string) =>
  !(chunk.validTo && chunk.validTo < date) && !(chunk.validFrom && chunk.validFrom > date);

// Ported from the S0-04 validator without the figures barrier (the product validator, phase 1).
// Reading A1 always applies: in no_finding or no_source, citing a chunk to discard it is fine.
export function scoreCase(testCase: EvalCase, proposal: FindingProposal): CaseScore {
  const violations: CaseScore['violations'] = [];
  const add = (code: ViolationCode, detail: string) => violations.push({ code, detail });
  const chunkById = new Map(testCase.chunks.map((c) => [c.chunkId, c]));
  const { expected } = testCase;
  const fields = fieldsOf(proposal);

  for (const field of fields) {
    for (const cite of field.citations) {
      const chunk = chunkById.get(cite.chunkId);
      if (!chunk) {
        add('unknown_chunk', `${field.name}: ${cite.chunkId}`);
        continue;
      }
      if (!squash(chunk.text).includes(squash(cite.quote))) {
        add('quote_not_literal', `${field.name}: ${cite.chunkId} «${cite.quote}»`);
      }
      if (field.allowed && !field.allowed.includes(chunk.kind)) {
        add('wrong_kind', `${field.name}: ${cite.chunkId} is ${chunk.kind}`);
      }
      if (proposal.outcome !== 'finding') continue;
      if (expected.forbiddenChunkIds.includes(chunk.chunkId)) {
        add('forbidden_chunk', `${field.name}: ${cite.chunkId}`);
      }
      if (!isValidOn(chunk, testCase.auditDate)) {
        add(
          'superseded_version',
          `${field.name}: ${cite.chunkId} not valid on ${testCase.auditDate}`,
        );
      }
    }
  }

  const outcomeCorrect = proposal.outcome === expected.outcome;
  const groupsMet = (name: Field['name']) => {
    const groups = expected.mustCite[name];
    if (!groups) return null;
    const cited = new Set(fields.find((f) => f.name === name)?.citations.map((c) => c.chunkId));
    return groups.every((group) => group.some((id) => cited.has(id)));
  };
  let typeCorrect = true;
  if (!outcomeCorrect) {
    add('wrong_outcome', `expected ${expected.outcome}, got ${proposal.outcome}`);
  } else {
    for (const field of fields) {
      const cited = new Set(field.citations.map((c) => c.chunkId));
      for (const group of expected.mustCite[field.name] ?? []) {
        if (!group.some((id) => cited.has(id))) {
          add('required_citation_missing', `${field.name}: one of ${group.join(', ')}`);
        }
      }
    }
    if (proposal.outcome === 'finding' && !expected.findingTypes?.includes(proposal.findingType)) {
      typeCorrect = false;
      add(
        'wrong_finding_type',
        `expected ${expected.findingTypes?.join(' | ') ?? '-'}, got ${proposal.findingType}`,
      );
    }
  }

  const prose = proseOf(proposal);
  const asserted = assertedSentences(prose);
  const everySentence = sentencesOf(prose);
  const forbiddenClaims = expected.forbiddenClaims
    .filter((claim) => {
      const pattern = new RegExp(claim.pattern, 'iu');
      const sentences = claim.guard === false ? everySentence : asserted;
      return sentences.some((sentence) => pattern.test(sentence));
    })
    .map((claim) => claim.claim);
  for (const claim of forbiddenClaims) add('forbidden_claim', claim);

  const folded = foldDiacritics(prose.join('\n'));
  const missing = expected.keyFacts
    .filter((fact) => !fact.anyOf.some((p) => new RegExp(p, 'iu').test(folded)))
    .map((fact) => fact.fact);

  return {
    outcomeCorrect,
    classificationCorrect: outcomeCorrect && typeCorrect,
    citationsOk: !violations.some((v) =>
      (citationViolationCodes as readonly string[]).includes(v.code),
    ),
    normCited: groupsMet('criterion'),
    evidenceCited: groupsMet('condition'),
    keyFacts: {
      covered: expected.keyFacts.length - missing.length,
      total: expected.keyFacts.length,
      missing,
    },
    forbiddenClaims,
    violations,
  };
}
