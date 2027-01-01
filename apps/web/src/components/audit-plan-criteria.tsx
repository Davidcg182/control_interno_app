import {
  type AuditPlanContentDto,
  auditPlanLimits,
  type AuditRegulationsDto,
} from '@app/audits/contracts';
import { useId } from 'react';
import { FormField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { planControlId } from '@/lib/plan-controls';

type Criterion = AuditPlanContentDto['criteria'][number];
type Norms = Pick<AuditRegulationsDto['selected'][number], 'code' | 'title'>[];

const withoutNorm = 'Sin norma';

export const criterionTextId = (index: number) => `plan-criterion-${String(index)}`;

interface AuditPlanCriteriaProps {
  criteria: Criterion[];
  // The norms of the audit: the only ones a criterion may refer to.
  norms: Norms;
  readOnly: boolean;
  onChange: (criteria: Criterion[]) => void;
}

export function AuditPlanCriteria({ criteria, norms, readOnly, onChange }: AuditPlanCriteriaProps) {
  return (
    <div className="flex flex-col gap-4">
      {criteria.length === 0 && <p className="text-muted-foreground">Aún no hay criterios.</p>}
      {criteria.map((criterion, index) => (
        <CriterionFields
          key={index}
          number={index + 1}
          criterion={criterion}
          norms={norms}
          readOnly={readOnly}
          onChange={(next) => {
            onChange(criteria.with(index, next));
          }}
          onRemove={() => {
            onChange(criteria.toSpliced(index, 1));
          }}
        />
      ))}
      {!readOnly && (
        <Button
          id={planControlId('criteria')}
          type="button"
          variant="outline"
          size="sm"
          className="self-start"
          disabled={criteria.length >= auditPlanLimits.criteria}
          onClick={() => {
            onChange([...criteria, { regulationCode: null, text: '' }]);
          }}
        >
          Agregar criterio
        </Button>
      )}
    </div>
  );
}

function CriterionFields({
  number,
  criterion: { regulationCode, text },
  norms,
  readOnly,
  onChange,
  onRemove,
}: {
  number: number;
  criterion: Criterion;
  norms: Norms;
  readOnly: boolean;
  onChange: (criterion: Criterion) => void;
  onRemove: () => void;
}) {
  const normId = useId();
  const nameOf = (code: string) => norms.find((n) => n.code === code)?.title ?? code;
  const codes = norms.map((n) => n.code);
  // Somebody may have removed it from the audit since: the person has to see it to change it.
  const offered =
    regulationCode === null || codes.includes(regulationCode) ? codes : [...codes, regulationCode];
  return (
    <fieldset className="flex flex-col gap-3 rounded-lg border p-4">
      <legend className="px-1 text-sm font-medium">Criterio {number}</legend>
      {readOnly ? (
        <p>{regulationCode === null ? withoutNorm : nameOf(regulationCode)}</p>
      ) : (
        <div className="flex flex-col gap-2">
          <Label htmlFor={normId}>Norma</Label>
          <select
            id={normId}
            className="h-8 rounded-lg border border-input bg-background px-2.5 text-sm"
            value={regulationCode ?? ''}
            onChange={(event) => {
              onChange({ regulationCode: event.target.value || null, text });
            }}
          >
            <option value="">{withoutNorm}</option>
            {offered.map((code) => (
              <option key={code} value={code}>
                {nameOf(code)}
              </option>
            ))}
          </select>
        </div>
      )}
      <FormField
        id={criterionTextId(number - 1)}
        label="Texto"
        optional
        multiline
        readOnly={readOnly}
        maxLength={auditPlanLimits.criterion}
        value={text}
        onChange={(next) => {
          onChange({ regulationCode, text: next });
        }}
      />
      {!readOnly && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="self-end"
          aria-label={`Quitar criterio ${String(number)}`}
          onClick={onRemove}
        >
          Quitar
        </Button>
      )}
    </fieldset>
  );
}
