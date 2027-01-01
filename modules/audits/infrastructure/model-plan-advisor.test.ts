import { GenerationError, type GenerateJsonRequest } from '@app/ai/json-generator';
import { describe, expect, it } from 'vitest';
import type { PlanAdviceRequest } from '../application/index.ts';
import { createModelPlanAdvisor } from './model-plan-advisor.ts';

const request: PlanAdviceRequest = {
  title: 'Talento humano 2026',
  objective: 'Verificar la gestión',
  scope: 'Vigencia 2026',
  auditedArea: 'Secretaría General',
  auditedProcess: 'Talento humano',
  team: { leadAuditors: 1, auditors: 2, assistants: 0 },
  passages: [{ ref: 'F-01', heading: 'Ley 87 de 1993 — Artículo 12', text: 'e) Velar por…' }],
};

const written = {
  humanResources: ['1 auditor líder', ' Un  abogado\nde apoyo '],
  physicalResources: ['Computador'],
  auditRisks: ['Entrega tardía'],
  auditOpportunities: ['Mejorar'],
  processRisks: ['Pérdida de datos'],
  processOpportunities: [] as string[],
  criteria: [{ ref: 'F-01', quote: 'Velar por', text: 'Se verificará.' }],
};

function setup(answer: () => unknown = () => written) {
  const sent: GenerateJsonRequest[] = [];
  const failures: unknown[] = [];
  const advisor = createModelPlanAdvisor(
    {
      generateJson: (asked) => {
        sent.push(asked);
        return new Promise((resolve) => {
          resolve({ output: answer(), modelVersion: 'gemini-x-001' });
        });
      },
    },
    (error) => failures.push(error),
  );
  return { advisor, sent, failures };
}

describe('the plan advisor on a model', () => {
  it('gives each block under its title, so each one is decided apart', async () => {
    expect(await setup().advisor.suggest(request)).toEqual({
      ok: true,
      value: {
        draft: {
          resources: ['Humanos\n- 1 auditor líder\n- Un abogado de apoyo', 'Físicos\n- Computador'],
          risksAndOpportunities: [
            'De la auditoría\nRiesgos:\n- Entrega tardía\nOportunidades:\n- Mejorar',
            'Del proceso auditado\nRiesgos:\n- Pérdida de datos',
          ],
          criteria: written.criteria,
        },
        model: 'gemini-x-001',
        promptVersion: 'plan-suggestions-v2',
      },
    });
  });

  it('leaves out a block with nothing in it', async () => {
    const { advisor } = setup(() => ({
      ...written,
      physicalResources: [' '],
      processRisks: [],
    }));

    expect(await advisor.suggest(request)).toMatchObject({
      value: {
        draft: {
          resources: ['Humanos\n- 1 auditor líder\n- Un abogado de apoyo'],
          risksAndOpportunities: [expect.stringMatching(/^De la auditoría/)],
        },
      },
    });
  });

  it('sends the plan and the passages as data, apart from the instructions', async () => {
    const { advisor, sent } = setup();

    await advisor.suggest(request);

    expect(JSON.parse(sent[0]?.input ?? '')).toEqual(request);
    expect(sent[0]?.instructions).not.toContain(request.objective);
  });

  it.each(['quota_exhausted', 'unavailable', 'invalid_output'] as const)(
    'answers %s and says the cause to whoever logs it',
    async (reason) => {
      const cause = new GenerationError(reason, 'why');
      const { advisor, failures } = setup(() => {
        throw cause;
      });

      expect(await advisor.suggest(request)).toEqual({ ok: false, error: reason });
      expect(failures).toEqual([cause]);
    },
  );

  it.each([
    ['another shape', { humanResources: 'x' }],
    ['the null character', { ...written, auditRisks: ['a\u0000'] }],
    [
      'half of a surrogate pair',
      { ...written, criteria: [{ ref: 'F-01', quote: '\uD83D', text: 'a' }] },
    ],
  ])('answers invalid_output to %s, without repeating the text', async (_case, output) => {
    const { advisor, failures } = setup(() => output);

    expect(await advisor.suggest(request)).toEqual({ ok: false, error: 'invalid_output' });
    expect(String(failures[0])).toMatch(/shape/);
    expect(String(failures[0])).not.toContain('F-01');
  });

  it('does not hide a failure of ours', async () => {
    const { advisor } = setup(() => {
      throw new TypeError('bug');
    });

    await expect(advisor.suggest(request)).rejects.toThrow('bug');
  });
});
