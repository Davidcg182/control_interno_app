import type { InspectedFieldDto, InspectedFormDesignDto } from '@app/platform/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type SubmitEvent, useId, useState } from 'react';
import {
  type ChosenDesign,
  formTemplatesQueryOptions,
  inspectionQueryOptions,
  optionalAmong,
  registerFormVersion,
} from '@/api/form-templates';
import { fileIdentity } from '@/api/uploads';
import { useAttemptKey } from '@/api/use-attempt-key';
import { FileField } from '@/components/file-field';
import { FormField } from '@/components/form-field';
import {
  FormTemplateProblem,
  hasUnusableTags,
  kindNames,
  KnownFieldsNotice,
} from '@/components/form-template-problem';
import { Button } from '@/components/ui/button';

let choices = 0;
const nextChoice = () => (choices += 1);

const empty = { formVersion: '', effectiveFrom: '' };

/** Without a form it uploads a new one; with it, its next version. */
export function FormVersionForm({ template }: { template?: { code: string; title: string } }) {
  const queryClient = useQueryClient();
  const titleId = useId();
  const attempt = useAttemptKey();
  const initial = { code: template?.code ?? '', title: template?.title ?? '', ...empty };
  const [details, setDetails] = useState(initial);
  // The code the file is compared against: not each letter while it is being typed.
  const [comparedCode, setComparedCode] = useState(initial.code);
  const [design, setDesign] = useState<ChosenDesign | null>(null);
  // Undefined until the person chooses: the answer proposes the ones of the last version.
  const [optional, setOptional] = useState<string[]>();
  const [round, setRound] = useState(0);
  const inspection = useQuery(inspectionQueryOptions(comparedCode, design, optional));
  const inspected = inspection.data;
  const sections = optional ?? optionalAmong(inspected?.fields ?? []);
  const register = useMutation({
    mutationFn: (file: File) =>
      registerFormVersion(
        details,
        file,
        sections,
        attempt.keyFor([details, sections, fileIdentity(file)]),
      ),
    onSuccess: async () => {
      attempt.reset();
      setDetails(initial);
      setComparedCode(initial.code);
      setDesign(null);
      setRound((n) => n + 1);
      await queryClient.invalidateQueries({ queryKey: formTemplatesQueryOptions.queryKey });
    },
  });
  // The message of the last attempt says nothing about what the person is changing now.
  const forgetAttempt = () => {
    if (!register.isPending) register.reset();
  };
  const field = (name: keyof typeof initial) => ({
    value: details[name],
    onChange: (value: string) => {
      forgetAttempt();
      setDetails((current) => ({ ...current, [name]: value }));
    },
  });
  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    if (design) register.mutate(design.file);
  };

  return (
    <form
      aria-labelledby={titleId}
      className="flex max-w-xl flex-col gap-4"
      onSubmit={onSubmit}
      onBlur={() => {
        setComparedCode(details.code.trim());
      }}
    >
      <h3 id={titleId} className="font-semibold">
        {template ? `Nueva versión de ${template.code}` : 'Subir un formato'}
      </h3>
      {!template && (
        <FormField label="Código" placeholder="FO-EM-05" maxLength={20} {...field('code')} />
      )}
      <FormField label="Título" maxLength={200} {...field('title')} />
      <FormField label="Versión" placeholder="02" maxLength={10} {...field('formVersion')} />
      <FormField
        label="Rige desde"
        type="date"
        hint="Una fecha futura deja la versión programada: la actual sigue rigiendo hasta ese día."
        {...field('effectiveFrom')}
      />
      <FileField
        key={round}
        label="Archivo de Word (.docx)"
        hint="El diseño con sus marcadores. Al elegirlo ves los campos; todavía no se guarda nada."
        extension=".docx"
        onChange={(file) => {
          forgetAttempt();
          setOptional(undefined);
          setDesign(file && { file, choice: nextChoice() });
        }}
      />
      {design && !comparedCode && (
        <p className="text-sm text-muted-foreground">Escribe el código para revisar el archivo.</p>
      )}
      {inspection.isLoading && <p className="text-muted-foreground">Leyendo el archivo…</p>}
      {inspection.isError && <FormTemplateProblem error={inspection.error} />}
      {inspected && (
        <InspectedDesign
          code={comparedCode}
          inspected={inspected}
          optional={sections}
          onOptionalChange={(paths) => {
            forgetAttempt();
            setOptional(paths);
          }}
        />
      )}
      {register.isError && <FormTemplateProblem error={register.error} />}
      <Button
        type="submit"
        className="self-start"
        disabled={
          !inspected ||
          hasUnusableTags(inspected.knownFields) ||
          inspection.isFetching ||
          register.isPending
        }
      >
        Registrar versión
      </Button>
    </form>
  );
}

function InspectedDesign({
  code,
  inspected: { fields, comparison, knownFields },
  optional,
  onOptionalChange,
}: {
  code: string;
  inspected: InspectedFormDesignDto;
  optional: readonly string[];
  onOptionalChange: (paths: string[]) => void;
}) {
  const toggle = (path: string) => {
    onOptionalChange(
      optional.includes(path) ? optional.filter((p) => p !== path) : [...optional, path].toSorted(),
    );
  };
  return (
    <div className="flex flex-col gap-3 rounded-lg border p-4 text-sm">
      <p className="font-medium">Campos del formato</p>
      <p className="text-muted-foreground">
        Una sección se repite, salvo que la marques como opcional: aparece una vez o no aparece.
      </p>
      <FieldTree label="Campos del formato" fields={fields} optional={optional} onToggle={toggle} />
      {comparison && <Changes comparison={comparison} />}
      {knownFields && <KnownFieldsNotice code={code} known={knownFields} />}
    </div>
  );
}

function FieldTree({
  label,
  fields,
  optional,
  onToggle,
}: {
  label?: string;
  fields: readonly InspectedFieldDto[];
  optional: readonly string[];
  onToggle: (path: string) => void;
}) {
  return (
    <ul aria-label={label} className="flex flex-col gap-1 border-l pl-3">
      {fields.map(({ name, kind, path, choosable, fields: children = [] }) => (
        <li key={path} className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-x-3">
            <span className="font-mono">{name}</span>
            <span className="text-muted-foreground">{kindNames[kind]}</span>
            {choosable && (
              <label className="flex items-center gap-1">
                <input
                  type="checkbox"
                  aria-label={`${path} es opcional`}
                  checked={optional.includes(path)}
                  onChange={() => {
                    onToggle(path);
                  }}
                />
                Opcional
              </label>
            )}
          </div>
          {children.length > 0 && (
            <FieldTree fields={children} optional={optional} onToggle={onToggle} />
          )}
        </li>
      ))}
    </ul>
  );
}

function Changes({
  comparison: { formVersion, added, removed, changed },
}: {
  comparison: NonNullable<InspectedFormDesignDto['comparison']>;
}) {
  const title = `Cambios frente a la versión ${formVersion}`;
  const lines = [
    ...added.map((path) => `Nuevo: ${path}`),
    ...removed.map((path) => `Ya no está: ${path}`),
    ...changed.map(
      ({ path, from, to }) =>
        `Cambia: ${path}, de ${kindNames[from].toLowerCase()} a ${kindNames[to].toLowerCase()}`,
    ),
  ];
  if (lines.length === 0) return <p>Tiene los mismos campos que la versión {formVersion}.</p>;
  return (
    <>
      <p className="font-medium">{title}</p>
      <ul aria-label={title} className="list-disc pl-4">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </>
  );
}
