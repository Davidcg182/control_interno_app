import { useId } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface FormFieldProps {
  label: string;
  hint?: string;
  optional?: boolean;
  type?: 'url' | 'date';
  placeholder?: string;
  maxLength?: number;
  value: string;
  onChange: (value: string) => void;
}

export function FormField({ label, hint, optional = false, onChange, ...input }: FormFieldProps) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        required={!optional}
        {...input}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
    </div>
  );
}
