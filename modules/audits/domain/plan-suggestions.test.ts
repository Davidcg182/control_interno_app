import { describe, expect, it } from 'vitest';
import { type AuditPlanContent, emptyAuditPlan } from './audit-plan.ts';
import {
  type ConsultedPassage,
  decideSuggestions,
  missingForSuggestions,
  type PlanDraft,
  type PlanSuggestion,
  reviewDraft,
} from './plan-suggestions.ts';

const law87 = 'LEY-87-1993';
const decree1083 = 'DEC-1083-2015';

const passage = (changes: Partial<ConsultedPassage> = {}): ConsultedPassage => ({
  ref: 'F-01',
  passageId: 'passage-1',
  versionId: 'version-1',
  documentCode: law87,
  location: 'art. 12, lit. e)',
  citation: 'Ley 87 de 1993, art. 12, lit. e)',
  heading: 'Ley 87 de 1993 — Artículo 12. Funciones',
  text: 'e) Velar por el cumplimiento de las leyes\n en un plazo de 30 días;',
  ...changes,
});

const criterion = (changes: Partial<PlanDraft['criteria'][number]> = {}) => ({
  ref: 'F-01',
  quote: 'Velar por el cumplimiento de las leyes',
  text: 'Se verificará que la oficina vele por las leyes.',
  ...changes,
});

const review = (
  draft: Partial<PlanDraft>,
  chosenCodes = [law87],
  given: Partial<ConsultedPassage> = {},
) =>
  reviewDraft(
    { resources: [], risksAndOpportunities: [], criteria: [], ...draft },
    {
      passages: [passage(given)],
      chosenCodes,
      planTexts: ['Vigencia 2026, muestra de 30 hojas y 2.000 registros', '1 auditor líder'],
    },
  );

const planWith = (content: Partial<AuditPlanContent>): AuditPlanContent => ({
  ...emptyAuditPlan,
  ...content,
});

describe('missingForSuggestions', () => {
  it('names what the plan still needs, in the order of the form', () => {
    expect(missingForSuggestions(emptyAuditPlan, [])).toEqual([
      'regulations',
      'objective',
      'scope',
    ]);
    expect(missingForSuggestions(planWith({ objective: 'a' }), [law87])).toEqual(['scope']);
    expect(missingForSuggestions(planWith({ objective: 'a', scope: 'b' }), [law87])).toEqual([]);
  });
});

describe('reviewDraft: criteria', () => {
  it('keeps one whose quote is in the passage, and takes the norm and the place from it', () => {
    const { suggestions, discarded, uncoveredCodes } = review({ criteria: [criterion()] });

    expect(suggestions).toEqual([
      {
        id: expect.any(String) as string,
        field: 'criteria',
        regulationCode: law87,
        text: 'art. 12, lit. e): Se verificará que la oficina vele por las leyes.',
        citation: {
          passageId: 'passage-1',
          versionId: 'version-1',
          label: 'Ley 87 de 1993, art. 12, lit. e)',
          quote: 'Velar por el cumplimiento de las leyes',
        },
      },
    ]);
    expect([discarded, uncoveredCodes]).toEqual([0, []]);
  });

  it('shows the lead-in of the list beside the quote, and believes its figures', () => {
    const leadIn = 'Dentro de los 45 días siguientes, el jefe deberá:';
    const { suggestions } = review(
      { criteria: [criterion({ text: 'Se verificará que vele por las leyes en 45 días.' })] },
      [law87],
      { leadIn },
    );

    expect(suggestions).toMatchObject([{ citation: { leadIn } }]);
  });

  const titled = {
    heading: 'Decreto 1083 de 2015 — Artículo 2.2.5.1.5. Procedimiento para la verificación',
    text: 'ARTÍCULO 2.2.5.1.5 PROCEDIMIENTO PARA LA VERIFICACIÓN. <Artículo modificado por el Decreto 648 de 2017> Corresponde al jefe de personal verificar los requisitos:',
  };
  const first = 'ARTÍCULO 4o. ELEMENTOS PARA EL SISTEMA.';

  it.each([
    ['the title', 'PROCEDIMIENTO PARA LA VERIFICACIÓN.', titled],
    ['the title with its article', 'ARTÍCULO 2.2.5.1.5 PROCEDIMIENTO PARA LA VERIFICACIÓN', titled],
    [
      'the title and a cut note of the publisher',
      'PROCEDIMIENTO PARA LA VERIFICACIÓN. <Artículo modificado por',
      titled,
    ],
    [
      'the title of an ordinal article',
      first,
      { heading: 'Ley 87 — Artículo 4. Elementos para el sistema', text: `${first} La entidad.` },
    ],
  ])('drops one that quotes only %s', (_case, quote, given) => {
    const { suggestions, discarded } = review({ criteria: [criterion({ quote })] }, [law87], given);

    expect([suggestions, discarded]).toEqual([[], 1]);
  });

  it.each(['Corresponde al jefe de personal', titled.text])(
    'keeps one that quotes more than the title: %s',
    (quote) => {
      const criteria = [criterion({ quote, text: 'Se verificará.' })];

      expect(review({ criteria }, [law87], titled).suggestions).toHaveLength(1);
    },
  );

  it('does not take a quote from the lead-in', () => {
    const quote = 'el jefe de la oficina deberá';
    const { suggestions, discarded } = review({ criteria: [criterion({ quote })] }, [law87], {
      leadIn: `Al cierre, ${quote}:`,
    });

    expect([suggestions, discarded]).toEqual([[], 1]);
  });

  it.each([
    ['a quote with other spaces', { quote: 'cumplimiento  de las leyes en un\tplazo de 30 días' }],
    ['a figure of the passage', { text: 'Se verificará el plazo de 30 días.' }],
    ['the year the plan audits', { text: 'Se verificarán las medidas de la vigencia 2026.' }],
    ['the norm of its own passage', { text: 'Se verificará el artículo 12 de la Ley 87.' }],
  ])('keeps %s', (_case, changes) => {
    expect(review({ criteria: [criterion(changes)] }).suggestions).toHaveLength(1);
  });

  it.each([
    ['a passage that does not exist', { ref: 'F-09' }],
    ['a quote that was changed', { quote: 'Velar por el cumplimiento de las normas' }],
    ['a quote that is too short', { quote: 'cumplimiento de las' }],
    ['a figure that is not in the passage', { text: 'Se verificará el plazo de 15 días.' }],
    ['a year nobody wrote', { text: 'Se verificarán las medidas de la vigencia 2023.' }],
    ['a figure of the plan that is no year', { text: 'Se verificarán 2000 registros.' }],
    ['a whole date, when the plan only says its year', { text: 'Se verificará al 15/03/2026.' }],
    ['a norm that is not in the passage', { text: 'Se verificará la Ley 1474 de 2011.' }],
    ['an empty text', { text: '  ' }],
  ])('discards %s, and leaves its norm without a criterion', (_case, changes) => {
    const reviewed = review({ criteria: [criterion(changes)] });

    expect(reviewed).toEqual({ suggestions: [], discarded: 1, uncoveredCodes: [law87] });
  });

  it('names every chosen norm without a criterion, also one without passages', () => {
    const reviewed = review({ criteria: [criterion()] }, [decree1083, law87]);

    expect(reviewed.uncoveredCodes).toEqual([decree1083]);
  });
});

describe('reviewDraft: resources and risks', () => {
  it('keeps the blocks in the order of the form, with the figures of the plan', () => {
    const { suggestions } = review({
      risksAndOpportunities: ['Del proceso auditado\n- Pérdida de información'],
      resources: ['Humanos\n- 1 auditor líder durante la vigencia 2026 '],
    });

    expect(suggestions).toEqual([
      {
        id: expect.any(String) as string,
        field: 'resources',
        text: 'Humanos\n- 1 auditor líder durante la vigencia 2026',
      },
      {
        id: expect.any(String) as string,
        field: 'risksAndOpportunities',
        text: 'Del proceso auditado\n- Pérdida de información',
      },
    ]);
    expect(new Set(suggestions.map((s) => s.id)).size).toBe(2);
  });

  it.each([
    ['names a norm', 'Conocimiento de la Ley 87 de 1993'],
    ['gives a figure that is not in the plan', '4 computadores'],
  ])('discards one that %s', (_case, text) => {
    for (const field of ['resources', 'risksAndOpportunities'] as const) {
      expect(review({ [field]: [text] })).toMatchObject({ suggestions: [], discarded: 1 });
    }
  });
});

describe('decideSuggestions', () => {
  const resources: PlanSuggestion = { id: 'r', field: 'resources', text: 'Humanos\n- Auditor' };
  const onLaw: PlanSuggestion = {
    id: 'c',
    field: 'criteria',
    regulationCode: law87,
    text: 'art. 12: Se verificará',
    citation: { passageId: 'p', versionId: 'v', label: 'l', quote: 'q' },
  };
  const decide = (
    content: Partial<AuditPlanContent>,
    { accepted = ['r', 'c'], decided = [] as string[] } = {},
  ) => decideSuggestions([resources, onLaw], decided, planWith(content), accepted);

  it('is applied while its text is still there, next to what was already written', () => {
    expect(
      decide({
        resources: 'Un computador\n\nHumanos\n- Auditor',
        criteria: [
          { regulationCode: law87, text: 'Otro' },
          { regulationCode: law87, text: onLaw.text },
        ],
      }),
    ).toEqual([
      { suggestionId: 'r', decision: 'applied' },
      { suggestionId: 'c', decision: 'applied' },
    ]);
  });

  it('is edited when the text is another', () => {
    expect(
      decide({
        resources: 'Humanos\n- Dos auditores',
        criteria: [{ regulationCode: law87, text: 'art. 12: Se revisará' }],
      }),
    ).toEqual([
      { suggestionId: 'r', decision: 'edited' },
      { suggestionId: 'c', decision: 'edited' },
    ]);
  });

  it.each(['Humanos\n- Auditor y un abogado', 'Recursos Humanos\n- Auditor'])(
    'is edited when its first or last line goes on: %j',
    (written) => {
      expect(decide({ resources: written })).toEqual([{ suggestionId: 'r', decision: 'edited' }]);
    },
  );

  it('stays pending when its field is empty or no criterion has its norm', () => {
    expect(decide({ criteria: [{ regulationCode: null, text: onLaw.text }] })).toEqual([]);
  });

  it('ignores what was decided, what nobody accepted and what is of another proposal', () => {
    const content = {
      resources: resources.text,
      criteria: [{ regulationCode: law87, text: onLaw.text }],
    };

    expect(decide(content, { decided: ['r'] })).toEqual([
      { suggestionId: 'c', decision: 'applied' },
    ]);
    expect(decide(content, { accepted: ['r', 'other'] })).toEqual([
      { suggestionId: 'r', decision: 'applied' },
    ]);
  });
});
