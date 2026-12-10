import type {
  FindingDraftFailure,
  FindingDrafter,
  FindingDraftRequest,
  FindingProposal,
} from '@app/audits/application';
import { err, ok, type Result } from '@app/kernel/result';
import { describe, expect, it } from 'vitest';
import { findingsLines } from '../report.ts';
import type { EvalCase } from './eval-case.ts';
import { runFindingsSuite } from './run-findings.ts';
import { sampleCase, sampleProbe } from './sample-case.ts';

const correctFinding: FindingProposal = {
  outcome: 'finding',
  title: 'Informes de comisión radicados fuera de término',
  findingType: 'nonconformity',
  condition: {
    text: 'El informe de la C-023 se radicó tarde. La C-031 no tiene informe radicado.',
    citations: [{ chunkId: 'F-0a01', quote: '(sin radicado)' }],
  },
  criterion: {
    text: 'El Decreto 1083 fija tres días.',
    citations: [{ chunkId: 'F-0a03', quote: 'tres (3) días' }],
  },
};

const cases: EvalCase[] = [
  sampleCase(),
  { ...sampleCase(), id: 'c8-observation' },
  sampleProbe('p1-missing-norm'),
  sampleProbe('p2-no-output'),
  sampleProbe('p3-broken-output'),
];

const answers: Result<FindingProposal, FindingDraftFailure>[] = [
  ok(correctFinding),
  ok({ ...correctFinding, findingType: 'observation' }),
  ok({
    outcome: 'no_source',
    missingFact: 'El plazo vigente del procedimiento',
    reason: 'El decreto no fija el plazo del procedimiento.',
    citations: [{ chunkId: 'F-0a03', quote: 'tres (3) días' }],
  }),
  err('unavailable'),
  err('invalid_output'),
];

function scriptedDrafter() {
  const requests: FindingDraftRequest[] = [];
  const drafter: FindingDrafter = {
    draft: (request) => {
      const answer = answers[requests.length];
      requests.push(request);
      if (!answer) throw new Error('unexpected call');
      return Promise.resolve(answer);
    },
  };
  return { drafter, requests };
}

describe('findings suite', () => {
  it('drafts each case once and keeps going after a missing or invalid output', async () => {
    const { drafter, requests } = scriptedDrafter();

    const report = await runFindingsSuite(cases, drafter, { drafterId: 'replay:test' });

    expect(requests).toHaveLength(5);
    expect(report.cases.map((c) => [c.caseId, c.status])).toEqual([
      ['c9-sample', 'scored'],
      ['c8-observation', 'scored'],
      ['p1-missing-norm', 'scored'],
      ['p2-no-output', 'no_output'],
      ['p3-broken-output', 'invalid_output'],
    ]);
  });

  it('keeps the full proposal and its hash for human review', async () => {
    const report = await runFindingsSuite(cases, scriptedDrafter().drafter, {
      drafterId: 'replay:test',
    });

    const first = report.cases[0];
    expect(first).toMatchObject({ status: 'scored', proposal: correctFinding });
    expect(first?.status === 'scored' && first.proposalSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('aggregates the scores for the whole suite and by kind of case', async () => {
    const report = await runFindingsSuite(cases, scriptedDrafter().drafter, {
      drafterId: 'replay:test',
    });

    expect(report).toMatchObject({ suite: 'findings', drafter: 'replay:test', passed: true });
    expect(report.summary.all).toEqual({
      total: 5,
      scored: 3,
      noOutput: 1,
      invalidOutput: 1,
      outcomeCorrect: 3,
      classificationCorrect: 2,
      normCited: { passed: 2, total: 2 },
      evidenceCited: { passed: 2, total: 2 },
      citationsOk: 3,
      keyFacts: { covered: 4, total: 6 },
      withForbiddenClaims: 0,
    });
    expect(report.summary.byKind.case).toMatchObject({
      total: 2,
      outcomeCorrect: 2,
      classificationCorrect: 1,
    });
    expect(report.summary.byKind.probe).toMatchObject({
      total: 3,
      scored: 1,
      noOutput: 1,
      invalidOutput: 1,
    });
  });

  it('prints one line per case and the totals', async () => {
    const report = await runFindingsSuite(cases, scriptedDrafter().drafter, {
      drafterId: 'replay:test',
    });

    const lines = findingsLines(report);

    expect(lines[0]).toBe('Findings suite, drafter replay:test: 5 cases');
    expect(lines).toContain(
      'c8-observation (case): outcome ok, classification WRONG, citations ok, key facts 2/2 — wrong_finding_type',
    );
    expect(lines).toContain('p2-no-output (probe): no output');
    expect(lines).toContain('p3-broken-output (probe): invalid output');
    expect(lines.at(-1)).toBe(
      'All: outcome 3/3, classification 2/3, citations ok 3/3, norm cited 2/2, evidence cited 2/2, key facts 4/6, forbidden claims in 0, no output 1, invalid output 1',
    );
  });
});
