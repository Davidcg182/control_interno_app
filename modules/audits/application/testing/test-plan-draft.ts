import type { PlanDraft } from '../../domain/plan-suggestions.ts';

// What the model answers in the tests: one suggestion of each field, and a criterion made up.
export const testPlanDraft: PlanDraft = {
  resources: ['Humanos\n- 1 auditor líder'],
  risksAndOpportunities: ['Del proceso auditado\n- Pérdida de información'],
  criteria: [
    {
      ref: 'F-01',
      quote: 'Velar por el cumplimiento de las leyes, normas y políticas',
      text: 'Se verificará que la oficina vele por el cumplimiento de las normas.',
    },
    { ref: 'F-01', quote: 'Un texto que la norma no dice', text: 'Se verificará.' },
  ],
};
