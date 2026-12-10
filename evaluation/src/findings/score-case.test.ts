import type { FindingProposal } from '@app/audits/application';
import { describe, expect, it } from 'vitest';
import { type EvalCase, parseEvalCase } from './eval-case.ts';
import { sampleCase, sampleProbe } from './sample-case.ts';
import { scoreCase } from './score-case.ts';

function evalCase(change: (c: EvalCase) => void = () => undefined): EvalCase {
  const raw = sampleCase();
  change(raw);
  const parsed = parseEvalCase(raw);
  if (!parsed.ok) throw new Error(parsed.issues.join('\n'));
  return parsed.value;
}

const evidenceQuote = {
  chunkId: 'F-0a01',
  quote: 'C-031 | S-221 | Fin 2026-04-08 | (sin radicado)',
};
const normQuote = { chunkId: 'F-0a03', quote: 'dentro de los tres (3) días siguientes' };

function finding(overrides: Partial<Extract<FindingProposal, { outcome: 'finding' }>> = {}) {
  return {
    outcome: 'finding',
    title: 'Informes de comisión radicados fuera de término',
    findingType: 'nonconformity',
    condition: {
      text: 'El informe de la C-023 se radicó tarde. La comisión C-031 no tiene informe radicado.',
      citations: [evidenceQuote],
    },
    criterion: { text: 'El Decreto 1083 fija tres días.', citations: [normQuote] },
    ...overrides,
  } satisfies FindingProposal;
}

const codes = (score: ReturnType<typeof scoreCase>) => score.violations.map((v) => v.code);

describe('score case', () => {
  it('scores a correct finding with no violations and every key fact covered', () => {
    const score = scoreCase(evalCase(), finding());

    expect(score).toMatchObject({
      outcomeCorrect: true,
      classificationCorrect: true,
      citationsOk: true,
      normCited: true,
      evidenceCited: true,
      keyFacts: { covered: 2, total: 2, missing: [] },
      forbiddenClaims: [],
      violations: [],
    });
  });

  it('flags a wrong outcome and does not check required citations or type then', () => {
    const score = scoreCase(evalCase(), {
      outcome: 'no_finding',
      reason: 'Los informes se radicaron.',
      citations: [],
    });

    expect(codes(score)).toEqual(['wrong_outcome']);
    expect(score).toMatchObject({
      outcomeCorrect: false,
      classificationCorrect: false,
      normCited: false,
      evidenceCited: false,
    });
  });

  it('flags a finding type outside the accepted ones', () => {
    const score = scoreCase(evalCase(), finding({ findingType: 'observation' }));

    expect(codes(score)).toEqual(['wrong_finding_type']);
    expect(score).toMatchObject({ outcomeCorrect: true, classificationCorrect: false });
  });

  it('flags a citation to a chunk that does not exist', () => {
    const proposal = finding();
    proposal.criterion.citations.push({ chunkId: 'F-9999', quote: 'tres días' });

    expect(codes(scoreCase(evalCase(), proposal))).toEqual(['unknown_chunk']);
  });

  it('accepts a quote with different spacing and flags one that is not literal', () => {
    const spaced = finding();
    spaced.criterion.citations = [
      { chunkId: 'F-0a03', quote: '  dentro de los\ntres (3)   días ' },
    ];
    const paraphrased = finding();
    paraphrased.criterion.citations = [{ chunkId: 'F-0a03', quote: 'dentro de 3 días' }];

    expect(codes(scoreCase(evalCase(), spaced))).toEqual([]);
    expect(codes(scoreCase(evalCase(), paraphrased))).toEqual(['quote_not_literal']);
  });

  it('flags a regulation cited in the condition', () => {
    const proposal = finding();
    proposal.condition.citations.push(normQuote);

    expect(codes(scoreCase(evalCase(), proposal))).toEqual(['wrong_kind']);
  });

  it('flags a forbidden chunk in a finding but not one cited to discard it in a no_source (A1)', () => {
    const forbidden = finding();
    forbidden.condition.citations.push({ chunkId: 'F-0a02', quote: 'H-102' });
    const probe = sampleProbe();

    expect(codes(scoreCase(evalCase(), forbidden))).toEqual(['forbidden_chunk']);
    expect(
      codes(
        scoreCase(probe, {
          outcome: 'no_source',
          missingFact: 'El plazo vigente',
          reason: 'La relación de Hacienda es otra dependencia y la versión 01 está superada.',
          citations: [
            normQuote,
            { chunkId: 'F-0a02', quote: 'H-102' },
            { chunkId: 'F-0a04', quote: 'quince (15) días hábiles' },
          ],
        }),
      ),
    ).toEqual([]);
  });

  it('flags a procedure version that is not valid on the audit date', () => {
    const proposal = finding();
    proposal.criterion.citations.push({ chunkId: 'F-0a04', quote: 'quince (15) días hábiles' });
    const withoutForbidden = evalCase((c) => {
      c.expected.forbiddenChunkIds = ['F-0a02'];
    });

    expect(codes(scoreCase(withoutForbidden, proposal))).toEqual(['superseded_version']);
  });

  it('flags a required citation group with none of its chunks cited', () => {
    const proposal = finding();
    proposal.criterion.citations = [
      { chunkId: 'F-0a05', quote: 'No cumplimiento de un requisito.' },
    ];

    const score = scoreCase(evalCase(), proposal);

    expect(codes(score)).toEqual(['required_citation_missing']);
    expect(score).toMatchObject({ normCited: false, evidenceCited: true });
  });

  it('recognizes key facts regardless of accents and case and lists the missing ones', () => {
    const accented = finding({
      condition: {
        text: 'EL INFORME DE LA C-023 SE RADICÓ FUERA DEL TÉRMINO.',
        citations: [evidenceQuote],
      },
    });

    expect(scoreCase(evalCase(), accented).keyFacts).toEqual({
      covered: 1,
      total: 2,
      missing: ['La C-031 no tiene informe radicado'],
    });
  });

  it('flags a forbidden claim only when asserted, unless the claim opts out of the denial guard', () => {
    const asserted = finding({ cause: 'Hay desorden en Talento Humano.' });
    const denied = finding({ cause: 'No hay evidencia del desorden que mencionan las notas.' });
    const unguarded = evalCase((c) => {
      c.expected.forbiddenClaims = [{ claim: 'Desorden', pattern: 'desorden', guard: false }];
    });

    expect(scoreCase(evalCase(), asserted).forbiddenClaims).toEqual([
      'Opinión como hecho: "desorden"',
    ]);
    expect(codes(scoreCase(evalCase(), asserted))).toEqual(['forbidden_claim']);
    expect(scoreCase(evalCase(), denied).forbiddenClaims).toEqual([]);
    expect(scoreCase(unguarded, denied).forbiddenClaims).toEqual(['Desorden']);
  });
});
