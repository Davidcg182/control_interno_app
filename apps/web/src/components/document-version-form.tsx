import {
  type EntityDocumentDto,
  type EntityDocumentKindDto,
  entityDocumentKindSchema,
  type RegisteredEntityDocumentDto,
} from '@app/regulations/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type SubmitEvent, useId, useState } from 'react';
import { entityDocumentsQueryOptions, registerDocument } from '@/api/entity-documents';
import { fileIdentity } from '@/api/uploads';
import { useAttemptKey } from '@/api/use-attempt-key';
import { EntityDocumentProblem } from '@/components/entity-document-problem';
import { FileField } from '@/components/file-field';
import { FormField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { documentKindNames } from '@/lib/document-kinds';

const readText = ({ status, pageCount, sectionCount }: RegisteredEntityDocumentDto) =>
  status === 'unchanged'
    ? 'El texto es el mismo que ya rige: no se registró otra versión.'
    : `Documento registrado. Se leyeron ${String(pageCount)} páginas y ${String(sectionCount)} secciones.`;

/** Without a document it registers a new one; with it, its next version. */
export function DocumentVersionForm({
  document,
}: {
  document?: Pick<EntityDocumentDto, 'code' | 'title' | 'kind'>;
}) {
  const queryClient = useQueryClient();
  const formId = useId();
  const attempt = useAttemptKey();
  const initial = {
    code: document?.code ?? '',
    title: document?.title ?? '',
    officialVersion: '',
    effectiveFrom: '',
    note: '',
  };
  const [kind, setKind] = useState<EntityDocumentKindDto>(document?.kind ?? 'procedure');
  const [fields, setFields] = useState(initial);
  const [file, setFile] = useState<File | null>(null);
  const [round, setRound] = useState(0);
  const register = useMutation({
    mutationFn: (chosen: File) => {
      const details = { ...fields, kind };
      return registerDocument(details, chosen, attempt.keyFor([details, fileIdentity(chosen)]));
    },
    onSuccess: async () => {
      attempt.reset();
      setFields(initial);
      setFile(null);
      setRound((n) => n + 1);
      await queryClient.invalidateQueries({ queryKey: entityDocumentsQueryOptions.queryKey });
    },
  });
  // The message of the last attempt says nothing about what the person is changing now.
  const forgetAttempt = () => {
    if (!register.isPending) register.reset();
  };
  const field = (name: keyof typeof initial) => ({
    value: fields[name],
    onChange: (value: string) => {
      forgetAttempt();
      setFields((current) => ({ ...current, [name]: value }));
    },
  });
  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    if (file) register.mutate(file);
  };

  return (
    <form
      aria-labelledby={`${formId}-title`}
      className="flex max-w-xl flex-col gap-4"
      onSubmit={onSubmit}
    >
      <h3 id={`${formId}-title`} className="font-semibold">
        {document ? `Nueva versión de ${document.code}` : 'Registrar un documento'}
      </h3>
      {!document && (
        <>
          <FormField label="Código" placeholder="PR-EM-01" maxLength={40} {...field('code')} />
          <FormField label="Título" maxLength={200} {...field('title')} />
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${formId}-kind`}>Tipo</Label>
            <select
              id={`${formId}-kind`}
              className="h-8 rounded-lg border border-input bg-background px-2 text-sm"
              value={kind}
              onChange={(event) => {
                forgetAttempt();
                setKind(entityDocumentKindSchema.parse(event.target.value));
              }}
            >
              {entityDocumentKindSchema.options.map((option) => (
                <option key={option} value={option}>
                  {documentKindNames[option]}
                </option>
              ))}
            </select>
          </div>
        </>
      )}
      <FormField
        label="Versión"
        hint="La que dice el documento."
        placeholder="09"
        maxLength={10}
        {...field('officialVersion')}
      />
      <FormField label="Rige desde" type="date" {...field('effectiveFrom')} />
      <FormField label="Motivo" maxLength={500} {...field('note')} />
      <FileField
        key={round}
        label="Archivo PDF"
        extension=".pdf"
        onChange={(chosen) => {
          forgetAttempt();
          setFile(chosen);
        }}
      />
      {register.isError && <EntityDocumentProblem error={register.error} />}
      <p role="status" className="text-sm">
        {register.isPending &&
          'Leyendo el documento… puede tardar un minuto. No cierres la página.'}
        {register.isSuccess && readText(register.data)}
      </p>
      <Button type="submit" className="self-start" disabled={!file || register.isPending}>
        Registrar documento
      </Button>
    </form>
  );
}
