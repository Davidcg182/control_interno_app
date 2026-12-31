import { useQuery } from '@tanstack/react-query';
import { leadCandidatesQueryOptions } from '@/api/audits';
import { ApiProblem } from '@/api/client';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Label } from '@/components/ui/label';

export function LeadSelect({
  id,
  label,
  value,
  onChange,
  currentLeadId,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (userId: string) => void;
  currentLeadId?: string | undefined;
}) {
  const listed = useQuery(leadCandidatesQueryOptions);
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <select
        id={id}
        required
        className="h-8 w-full rounded-lg border border-input bg-background px-2 text-sm"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        <option value="">Elige una persona</option>
        {listed.data?.candidates
          .filter(({ userId }) => userId !== currentLeadId)
          .map(({ userId, displayName }) => (
            <option key={userId} value={userId}>
              {displayName}
            </option>
          ))}
      </select>
      {listed.isError && (
        <Alert variant="destructive">
          <AlertDescription>No se pudo cargar quién puede liderar la auditoría.</AlertDescription>
        </Alert>
      )}
    </div>
  );
}

export const isLeadNotAssignable = (error: Error) =>
  error instanceof ApiProblem && error.code === 'lead_not_assignable';

export const leadNotAssignableMessage = 'Esa persona ya no puede liderar auditorías. Elige otra.';
