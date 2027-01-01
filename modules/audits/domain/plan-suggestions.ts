import { newId } from '@app/kernel/id';
import type { AuditPlanContent } from './audit-plan.ts';
import { figuresAreIn, normsIn, yearsIn } from './cited-figures.ts';

export const suggestedTextFields = ['resources', 'risksAndOpportunities'] as const;
export type SuggestedTextField = (typeof suggestedTextFields)[number];

export interface SuggestionCitation {
  readonly passageId: string;
  readonly versionId: string;
  readonly label: string;
  // Literal text of the passage.
  readonly quote: string;
  // What opens the list the passage is an item of. From the norm, never from the model.
  readonly leadIn?: string;
}

export type PlanSuggestion =
  | { readonly id: string; readonly field: SuggestedTextField; readonly text: string }
  | {
      readonly id: string;
      readonly field: 'criteria';
      readonly regulationCode: string;
      readonly text: string;
      readonly citation: SuggestionCitation;
    };

// What the model writes, before anything of it is believed.
export interface PlanDraft extends Readonly<Record<SuggestedTextField, readonly string[]>> {
  readonly criteria: readonly {
    readonly ref: string;
    readonly quote: string;
    readonly text: string;
  }[];
}

export interface ConsultedPassage {
  // What the model knows it by.
  readonly ref: string;
  readonly passageId: string;
  readonly versionId: string;
  readonly documentCode: string;
  readonly location: string;
  readonly citation: string;
  readonly heading: string;
  readonly leadIn?: string;
  readonly text: string;
}

export type MissingPlanData = 'regulations' | 'objective' | 'scope';

export const missingForSuggestions = (
  { objective, scope }: AuditPlanContent,
  chosenCodes: readonly string[],
): MissingPlanData[] => [
  ...(chosenCodes.length === 0 ? (['regulations'] as const) : []),
  ...(objective === '' ? (['objective'] as const) : []),
  ...(scope === '' ? (['scope'] as const) : []),
];

// Shorter than this, a quote is found almost anywhere and proves nothing.
const minQuoteLength = 20;

const squash = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim();

// Without notes of the publisher (even one cut by the quote), punctuation or the o of 4o.
const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/<[^<>]*>?/g, ' ')
    .replace(/(\d)[oº°](?!\p{L})/gu, '$1')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

// The title says what the article is about, not what it demands.
const isOnlyTitle = (quote: string, heading: string) => wordsOf(heading).includes(wordsOf(quote));

export interface ReviewedDraft {
  readonly suggestions: readonly PlanSuggestion[];
  readonly discarded: number;
  // Chosen norms left without a criterion.
  readonly uncoveredCodes: readonly string[];
}

// No source, no claim: what cannot be traced to a passage or to the plan is dropped and counted.
export function reviewDraft(
  draft: PlanDraft,
  given: {
    passages: readonly ConsultedPassage[];
    chosenCodes: readonly string[];
    planTexts: readonly string[];
  },
): ReviewedDraft {
  const texts = suggestedTextFields.flatMap((field) =>
    draft[field].map((written): PlanSuggestion | null => {
      const text = written.trim();
      const believed =
        text !== '' && normsIn(text).size === 0 && figuresAreIn(text, given.planTexts);
      return believed ? { id: newId(), field, text } : null;
    }),
  );
  // The period audited is said of the plan, not of the norm. Any other figure of the plan could pass
  // for something the norm demands.
  const auditedYears = given.planTexts.flatMap(yearsIn);
  const criteria = draft.criteria.map((criterion): PlanSuggestion | null => {
    const passage = given.passages.find(({ ref }) => ref === criterion.ref);
    if (!passage) return null;
    const quote = squash(criterion.quote);
    const text = criterion.text.trim();
    const source = [passage.heading, passage.leadIn ?? '', passage.text];
    const norms = new Set(source.flatMap((part) => [...normsIn(part)]));
    const believed =
      text !== '' &&
      quote.length >= minQuoteLength &&
      squash(passage.text).includes(quote) &&
      !isOnlyTitle(quote, passage.heading) &&
      [...normsIn(text)].every((norm) => norms.has(norm)) &&
      figuresAreIn(text, [...source, ...auditedYears]);
    if (!believed) return null;
    return {
      id: newId(),
      field: 'criteria',
      regulationCode: passage.documentCode,
      // The place comes from the citation, never from the model.
      text: `${passage.location}: ${text}`,
      citation: {
        passageId: passage.passageId,
        versionId: passage.versionId,
        label: passage.citation,
        quote,
        ...(passage.leadIn ? { leadIn: passage.leadIn } : {}),
      },
    };
  });
  const reviewed = [...texts, ...criteria];
  const suggestions = reviewed.filter((suggestion) => suggestion !== null);
  const covered = new Set(
    suggestions.flatMap((s) => (s.field === 'criteria' ? [s.regulationCode] : [])),
  );
  return {
    suggestions,
    discarded: reviewed.length - suggestions.length,
    uncoveredCodes: given.chosenCodes.filter((code) => !covered.has(code)),
  };
}

export const proposalDecisions = ['applied', 'edited', 'rejected'] as const;
export type ProposalDecision = (typeof proposalDecisions)[number];

export interface UsedSuggestion {
  readonly suggestionId: string;
  readonly decision: Exclude<ProposalDecision, 'rejected'>;
}

function useOf(
  suggestion: PlanSuggestion,
  content: AuditPlanContent,
): UsedSuggestion['decision'] | null {
  if (suggestion.field !== 'criteria') {
    const written = content[suggestion.field];
    if (written === '') return null;
    // Whole lines: a word added to its last one is already an edit.
    return `\n${written}\n`.includes(`\n${suggestion.text}\n`) ? 'applied' : 'edited';
  }
  const onItsNorm = content.criteria.filter((c) => c.regulationCode === suggestion.regulationCode);
  if (onItsNorm.length === 0) return null;
  return onItsNorm.some((c) => c.text === suggestion.text) ? 'applied' : 'edited';
}

// Told from the plan as it was saved, not from what the browser says it did.
export const decideSuggestions = (
  suggestions: readonly PlanSuggestion[],
  decidedIds: readonly string[],
  content: AuditPlanContent,
  acceptedIds: readonly string[],
): UsedSuggestion[] =>
  suggestions
    .filter(({ id }) => acceptedIds.includes(id) && !decidedIds.includes(id))
    .flatMap((suggestion) => {
      const decision = useOf(suggestion, content);
      return decision ? [{ suggestionId: suggestion.id, decision }] : [];
    });
