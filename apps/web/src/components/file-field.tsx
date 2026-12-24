import { useId, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface FileFieldProps {
  label: string;
  hint?: string;
  extension: '.docx' | '.pdf';
  onChange: (file: File | null) => void;
}

/** Only a convenience: the API checks the extension and the content again. */
export function FileField({ label, hint, extension, onChange }: FileFieldProps) {
  const id = useId();
  const [refused, setRefused] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="file"
        accept={extension}
        onChange={(event) => {
          const file = event.target.files?.[0] ?? null;
          const allowed = file?.name.toLowerCase().endsWith(extension) ?? true;
          setRefused(!allowed);
          onChange(allowed ? file : null);
        }}
      />
      {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      {refused && (
        <p role="alert" className="text-sm text-destructive">
          Elige un archivo {extension}.
        </p>
      )}
    </div>
  );
}
