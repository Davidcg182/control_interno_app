import type { AddCorpusSourceRequestDto, CorpusSourceKindDto } from '@app/regulations/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type SubmitEvent, useId, useState } from 'react';
import { addSource, regulationsQueryOptions } from '@/api/regulations';
import { useAttemptKey } from '@/api/use-attempt-key';
import { FormField } from '@/components/form-field';
import { RegulationProblem } from '@/components/regulation-problem';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { parseArticles } from '@/lib/articles';

const codeExamples: Record<CorpusSourceKindDto, string> = {
  law: 'LEY-87-1993',
  decree: 'DEC-1083-2015',
  guide: 'GUIA-AUD-DAFP',
};
const empty = { code: '', title: '', url: '', prefixes: '', compilesInto: '' };

export function AddRegulationForm() {
  const queryClient = useQueryClient();
  const attempt = useAttemptKey();
  const kindId = useId();
  const [kind, setKind] = useState<CorpusSourceKindDto>('law');
  const [fields, setFields] = useState(empty);
  const add = useMutation({
    mutationFn: (source: AddCorpusSourceRequestDto) => addSource(source, attempt.keyFor(source)),
    onSuccess: async () => {
      attempt.reset();
      setFields(empty);
      await queryClient.invalidateQueries({ queryKey: regulationsQueryOptions.queryKey });
    },
  });
  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    const articlePrefixes = parseArticles(fields.prefixes);
    const compilesInto = fields.compilesInto.trim();
    add.mutate({
      kind,
      code: fields.code.trim(),
      title: fields.title,
      url: fields.url,
      ...(kind !== 'guide' && articlePrefixes.length > 0 ? { articlePrefixes } : {}),
      ...(kind === 'decree' && compilesInto ? { compilesInto } : {}),
    });
  };
  const field = (name: keyof typeof empty) => ({
    value: fields[name],
    onChange: (value: string) => {
      setFields((current) => ({ ...current, [name]: value }));
    },
  });

  return (
    <form
      aria-labelledby="add-regulation-title"
      className="flex max-w-xl flex-col gap-4"
      onSubmit={onSubmit}
    >
      <h2 id="add-regulation-title" className="text-lg font-semibold">
        Registrar norma
      </h2>
      <div className="flex flex-col gap-2">
        <Label htmlFor={kindId}>Tipo</Label>
        <select
          id={kindId}
          className="h-8 rounded-lg border border-input bg-background px-2 text-sm"
          value={kind}
          onChange={(event) => {
            setKind(event.target.value as CorpusSourceKindDto);
          }}
        >
          <option value="law">Ley</option>
          <option value="decree">Decreto</option>
          <option value="guide">Guía</option>
        </select>
      </div>
      <FormField
        label="Código"
        placeholder={codeExamples[kind]}
        maxLength={40}
        {...field('code')}
      />
      <FormField label="Título" maxLength={200} {...field('title')} />
      <FormField label="Enlace oficial" type="url" maxLength={2000} {...field('url')} />
      {kind !== 'guide' && (
        <FormField
          label="Artículos que se cargan (opcional)"
          hint="Títulos, capítulos o artículos, separados por comas. Vacío: la norma completa."
          placeholder="2.2.21, 2.2.22"
          optional
          {...field('prefixes')}
        />
      )}
      {kind === 'decree' && (
        <FormField
          label="Decreto que lo compila (opcional)"
          placeholder="DEC-1083-2015"
          optional
          {...field('compilesInto')}
        />
      )}
      {add.isError && <RegulationProblem error={add.error} />}
      <Button type="submit" className="self-start" disabled={add.isPending}>
        Registrar norma
      </Button>
    </form>
  );
}
