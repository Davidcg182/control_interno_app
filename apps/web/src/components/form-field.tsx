import { useId } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

interface FormFieldProps {
  // For who needs to take the focus there.
  id?: string;
  label: string;
  hint?: string;
  error?: string | undefined;
  optional?: boolean;
  multiline?: boolean;
  readOnly?: boolean;
  type?: 'url' | 'date' | 'time';
  placeholder?: string;
  maxLength?: number;
  value: string;
  onChange: (value: string) => void;
}

export function FormField({
  id: givenId,
  label,
  hint,
  error,
  optional = false,
  multiline = false,
  onChange,
  ...input
}: FormFieldProps) {
  const ownId = useId();
  const id = givenId ?? ownId;
  const Control = multiline ? Textarea : Input;
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Control
        id={id}
        required={!optional}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        {...input}
        onChange={(event: { target: { value: string } }) => {
          onChange(event.target.value);
        }}
      />
      {error && (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {error}
        </p>
      )}
      {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
    </div>
  );
}
