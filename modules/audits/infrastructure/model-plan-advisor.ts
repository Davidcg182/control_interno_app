import { GenerationError, type JsonGenerator } from '@app/ai/json-generator';
import { err, ok } from '@app/kernel/result';
import { z } from 'zod';
import type { PlanAdvisor } from '../application/index.ts';
import { planSuggestionsV2 } from './prompts/plan-suggestions-v2.ts';

// jsonb keeps neither the null character nor half of a surrogate pair.
const text = z.string().refine((value) => !value.includes('\u0000') && value.isWellFormed());
const list = z.array(text);

const outputSchema = z.object({
  humanResources: list,
  physicalResources: list,
  auditRisks: list,
  auditOpportunities: list,
  processRisks: list,
  processOpportunities: list,
  criteria: z.array(z.object({ ref: text, quote: text, text })),
});

const strings = { type: 'array', items: { type: 'string' }, maxItems: 6 };
const criterion = {
  type: 'object',
  properties: {
    ref: { type: 'string', description: 'ref del fragmento' },
    quote: { type: 'string', description: 'Trozo literal y continuo del text del fragmento' },
    text: { type: 'string', description: 'Qué se verificará, sin nombrar la norma' },
  },
  required: ['ref', 'quote', 'text'],
};
// Flat on purpose: the simpler the schema, the fewer answers the provider refuses.
const sentSchema = {
  type: 'object' as const,
  properties: {
    criteria: { type: 'array', items: criterion, maxItems: 12 },
    humanResources: strings,
    physicalResources: strings,
    auditRisks: strings,
    auditOpportunities: strings,
    processRisks: strings,
    processOpportunities: strings,
  },
  required: Object.keys(outputSchema.shape),
};

const bulletsOf = (items: readonly string[]): string[] =>
  items
    .map((item) => item.replace(/\s+/g, ' ').trim())
    .filter((item) => item !== '')
    .map((item) => `- ${item}`);

const sectionOf = (title: string, items: readonly string[]): string[] => {
  const bullets = bulletsOf(items);
  return bullets.length > 0 ? [title, ...bullets] : [];
};

const blockOf = (title: string, lines: readonly string[]): string[] =>
  lines.length > 0 ? [[title, ...lines].join('\n')] : [];

// onFailure gets the cause for the log: whoever asked only learns one of three reasons.
export function createModelPlanAdvisor(
  generator: JsonGenerator,
  onFailure: (error: unknown) => void,
): PlanAdvisor {
  const ask = async (input: string) => {
    const { output, modelVersion } = await generator.generateJson({
      instructions: planSuggestionsV2.text,
      input,
      schema: sentSchema,
    });
    const parsed = outputSchema.safeParse(output);
    if (parsed.success) return { written: parsed.data, model: modelVersion };
    const paths = parsed.error.issues.map(({ path }) => path.join('.')).join(', ');
    throw new GenerationError('invalid_output', `The answer has another shape: ${paths}`);
  };

  return {
    suggest: async (request) => {
      try {
        const { written, model } = await ask(JSON.stringify(request));
        return ok({
          draft: {
            resources: [
              ...blockOf('Humanos', bulletsOf(written.humanResources)),
              ...blockOf('Físicos', bulletsOf(written.physicalResources)),
            ],
            risksAndOpportunities: [
              ...blockOf('De la auditoría', [
                ...sectionOf('Riesgos:', written.auditRisks),
                ...sectionOf('Oportunidades:', written.auditOpportunities),
              ]),
              ...blockOf('Del proceso auditado', [
                ...sectionOf('Riesgos:', written.processRisks),
                ...sectionOf('Oportunidades:', written.processOpportunities),
              ]),
            ],
            criteria: written.criteria,
          },
          model,
          promptVersion: planSuggestionsV2.version,
        });
      } catch (error) {
        if (!(error instanceof GenerationError)) throw error;
        onFailure(error);
        return err(error.reason);
      }
    },
  };
}
