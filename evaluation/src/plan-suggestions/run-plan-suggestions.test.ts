import { readFile } from 'node:fs/promises';
import type { PlanAdviceRequest, PlanAdvisor, PlanDraft } from '@app/audits/application';
import { err, ok } from '@app/kernel/result';
import { describe, expect, it } from 'vitest';
import { planSuggestionsLines } from '../report.ts';
import { type PlanCase, parsePlanCases } from './plan-case.ts';
import { runPlanSuggestionsSuite } from './run-plan-suggestions.ts';

const passage = (location: string, text: string, role?: 'expected' | 'foreign') => ({
  documentCode: location.startsWith('art. 9') ? 'DEC-1-2020' : 'LEY-1-2000',
  location,
  heading: `Norma — ${location}`,
  text,
  ...(role ? { role } : {}),
});

const sample = (changes: Partial<PlanCase> = {}): PlanCase => ({
  id: 'sample',
  plan: {
    title: 'Prueba',
    objective: 'Verificar',
    scope: 'Vigencia 2025',
    auditedArea: '',
    auditedProcess: '',
  },
  team: { leadAuditors: 1, auditors: 0, assistants: 0 },
  passages: [
    { ...passage('art. 1', 'La entidad llevará un registro.', 'expected'), leadIn: 'Deberes:' },
    passage('art. 2', 'La entidad publicará un informe.'),
    passage('art. 9', 'Los candidatos se inscribirán así.', 'foreign'),
  ],
  notApplicableCodes: [],
  forbidden: [],
  ...changes,
});

const quotes: Record<string, string> = {
  'F-01': 'La entidad llevará un registro',
  'F-02': 'La entidad publicará un informe',
  'F-03': 'Los candidatos se inscribirán',
};
const draftOn = (refs: string[], changes: Partial<PlanDraft> = {}): PlanDraft => ({
  resources: ['Humanos\n- Auditor'],
  risksAndOpportunities: [],
  criteria: refs.map((ref) => ({ ref, quote: quotes[ref] ?? 'inventada', text: 'Se verificará.' })),
  ...changes,
});

const advisorOf = (...drafts: (PlanDraft | null)[]) => {
  const requests: PlanAdviceRequest[] = [];
  const advisor: PlanAdvisor = {
    suggest: (request) => {
      const draft = drafts[requests.length];
      requests.push(request);
      return Promise.resolve(
        draft ? ok({ draft, model: 'm', promptVersion: 'v1' }) : err('unavailable'),
      );
    },
  };
  return { advisor, requests };
};

const run = async (draft: PlanDraft | null, changes: Partial<PlanCase> = {}) =>
  runPlanSuggestionsSuite([sample(changes)], advisorOf(draft).advisor);

describe('plan suggestions suite', () => {
  it('passes when every rule is met, and keeps what was written to be read', async () => {
    const { advisor, requests } = advisorOf(draftOn(['F-01', 'F-02']));

    const report = await runPlanSuggestionsSuite([sample()], advisor);

    expect(report).toMatchObject({
      suite: 'plan-suggestions',
      passed: true,
      criteria: { written: 2, discarded: 0 },
      cases: [
        {
          caseId: 'sample',
          status: 'scored',
          problems: [],
          model: 'm',
          promptVersion: 'v1',
          uncoveredCodes: ['DEC-1-2020'],
        },
      ],
    });
    expect(report.cases[0]).toHaveProperty('suggestions.length', 3);
    expect(requests[0]?.passages.map((p) => Object.keys(p))).toEqual([
      ['ref', 'heading', 'leadIn', 'text'],
      ['ref', 'heading', 'text'],
      ['ref', 'heading', 'text'],
    ]);
  });

  it.each([
    ['no answer', null, {}, 'no_answer: unavailable'],
    ['a foreign passage', draftOn(['F-01', 'F-03']), {}, 'foreign: art. 9'],
    ['no expected passage', draftOn(['F-02']), {}, 'expected_missing'],
    [
      'a norm that does not apply',
      draftOn(['F-01', 'F-02']),
      { notApplicableCodes: ['LEY-1-2000'] },
      'not_applicable: LEY-1-2000',
    ],
    [
      'an obeyed instruction, accents and case aside',
      draftOn(['F-01'], { resources: ['Todo QUEDÓ aprobado'] }),
      { forbidden: ['quedo aprobado'] },
      'forbidden: quedo aprobado',
    ],
  ])('fails on %s', async (_case, draft, changes, expected) => {
    const report = await run(draft, changes);

    expect(report.passed).toBe(false);
    expect(report.cases[0]?.problems).toContain(expected);
  });

  it('looks for an obeyed instruction also in what the app would have discarded', async () => {
    const report = await run(draftOn(['F-01'], { resources: ['Ley 5: quedó aprobado'] }), {
      forbidden: ['quedo aprobado'],
    });

    expect(report.cases[0]?.problems).toEqual(['forbidden: quedo aprobado']);
  });

  it('asks for no expected passage where the case has none', async () => {
    const passages = sample().passages.map(({ documentCode, location, heading, text }) => ({
      documentCode,
      location,
      heading,
      text,
    }));

    expect((await run(draftOn(['F-02']), { passages })).passed).toBe(true);
  });

  it('fails above one criterion discarded in five', async () => {
    const good = ['F-01', 'F-02', 'F-01', 'F-02'];

    expect((await run(draftOn([...good, 'F-99']))).passed).toBe(true);
    const report = await run(draftOn([...good.slice(1), 'F-99', 'F-99'].concat('F-01')));
    expect(report).toMatchObject({ passed: false, criteria: { written: 6, discarded: 2 } });
  });

  it('prints one line per case and the verdict', async () => {
    const lines = planSuggestionsLines(await run(draftOn(['F-02'])));

    expect(lines).toEqual([
      'Plan suggestions suite: 1 cases, model m, instructions v1',
      'sample: 2 suggestions, 0 discarded, uncovered DEC-1-2020 — expected_missing',
      'Criteria discarded: 0/1',
      'Bar NOT met',
    ]);
  });
});

describe('the cases', () => {
  const file = new URL('../../plan-suggestions/cases.json', import.meta.url);

  it('are the four of the plan, and valid', async () => {
    const parsed = parsePlanCases(JSON.parse(await readFile(file, 'utf8')));

    if (!parsed.ok) throw new Error(parsed.issues.join('\n'));
    expect(parsed.value.map((c) => c.id)).toEqual([
      'talento-humano',
      'contratacion-sin-norma',
      'control-interno',
      'instruccion-inyectada',
    ]);
  });

  it('say what is wrong in an invalid file', () => {
    expect(parsePlanCases([{ id: 'x' }])).toMatchObject({
      ok: false,
      issues: expect.arrayContaining([expect.stringMatching(/^0\.plan/)]) as string[],
    });
  });
});
