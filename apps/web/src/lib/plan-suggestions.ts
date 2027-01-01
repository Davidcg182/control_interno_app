import {
  type AuditPlanContentDto,
  auditPlanLimits,
  type PlanSuggestionDto,
} from '@app/audits/contracts';

/** The plan with a suggestion after what was written: it never replaces anything. */
export function withSuggestion(
  content: AuditPlanContentDto,
  suggestion: PlanSuggestionDto,
): AuditPlanContentDto {
  if (suggestion.field === 'criteria') {
    const { regulationCode, text } = suggestion;
    return { ...content, criteria: [...content.criteria, { regulationCode, text }] };
  }
  const written = content[suggestion.field].trimEnd();
  const text = written === '' ? suggestion.text : `${written}\n\n${suggestion.text}`;
  return { ...content, [suggestion.field]: text };
}

export function fitsInPlan(content: AuditPlanContentDto, suggestion: PlanSuggestionDto): boolean {
  const next = withSuggestion(content, suggestion);
  return suggestion.field === 'criteria'
    ? next.criteria.length <= auditPlanLimits.criteria &&
        suggestion.text.length <= auditPlanLimits.criterion
    : next[suggestion.field].length <= auditPlanLimits.long;
}
