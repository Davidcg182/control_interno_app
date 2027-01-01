import type { PlanSuggestionDto } from '@app/audits/contracts';
import type { PlanSuggestions } from '@/api/use-plan-suggestions';
import { Button } from '@/components/ui/button';

interface PlanSuggestionCardsProps {
  // The ones of one field.
  suggestions: PlanSuggestionDto[];
  fits: (suggestion: PlanSuggestionDto) => boolean;
  nameOfNorm: (code: string) => string;
  disabled: boolean;
  rejection: PlanSuggestions['reject'];
  onAccept: (suggestion: PlanSuggestionDto) => void;
  onEdit: (suggestion: PlanSuggestionDto) => void;
}

const label = 'Sugerencia de la IA';

export function PlanSuggestionCards({
  suggestions,
  fits,
  nameOfNorm,
  disabled,
  rejection,
  onAccept,
  onEdit,
}: PlanSuggestionCardsProps) {
  return suggestions.map((suggestion) => {
    const { id, field, text } = suggestion;
    const roomFor = fits(suggestion);
    const rejecting = rejection.isPending && rejection.variables === id;
    return (
      <article
        key={id}
        aria-label={label}
        className="flex flex-col gap-3 rounded-lg border border-dashed bg-muted/40 p-4 text-sm"
      >
        <p className="font-medium">{label}</p>
        {field === 'criteria' && <p>{nameOfNorm(suggestion.regulationCode)}</p>}
        <p className="whitespace-pre-line">{text}</p>
        {field === 'criteria' && (
          <>
            <p className="text-muted-foreground">{suggestion.citation.label}</p>
            <details>
              <summary className="cursor-pointer underline">Ver texto de la norma</summary>
              {suggestion.citation.leadIn && (
                <p className="mt-2 text-muted-foreground">
                  Introducción de la lista: «{suggestion.citation.leadIn}»
                </p>
              )}
              <blockquote className="mt-2 border-l-2 pl-3">
                «{suggestion.citation.quote}»
              </blockquote>
            </details>
          </>
        )}
        {field === 'risksAndOpportunities' && (
          <p className="text-muted-foreground">
            Los del proceso son genéricos: revísalos con la matriz de riesgos.
          </p>
        )}
        {!roomFor && (
          <p className="text-destructive">No cabe en el plan. Acorta lo escrito para aceptarla.</p>
        )}
        {rejection.isError && rejection.variables === id && (
          <p role="alert" className="text-destructive">
            No se pudo rechazar. Intenta de nuevo.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            disabled={disabled || rejecting || !roomFor}
            onClick={() => {
              onAccept(suggestion);
            }}
          >
            Aceptar
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || rejecting || !roomFor}
            onClick={() => {
              onEdit(suggestion);
            }}
          >
            Editar
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled || rejecting}
            onClick={() => {
              rejection.mutate(id);
            }}
          >
            Rechazar
          </Button>
        </div>
      </article>
    );
  });
}
