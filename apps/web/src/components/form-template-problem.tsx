import {
  type FormDesignIssueDto,
  formDesignIssueSchema,
  type FormFieldKindDto,
  type InspectedFormDesignDto,
} from '@app/platform/contracts';
import { z } from 'zod';
import { ApiProblem } from '@/api/client';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { formFieldName } from '@/lib/form-field-names';

const messages: Record<string, string> = {
  validation_failed: 'Revisa los datos: el código, el título, la versión y la fecha.',
  unsupported_file_extension: 'Elige un archivo .docx.',
  unsupported_media_type: 'Elige un archivo .docx.',
  not_a_docx:
    'El archivo no se pudo leer como .docx. Ábrelo en Word, guárdalo como «Documento de Word (.docx)» y súbelo de nuevo.',
  macro_enabled: 'El archivo tiene macros. Guárdalo sin macros, como .docx, y súbelo de nuevo.',
  external_content:
    'El archivo toma contenido de fuera: una imagen vinculada o una plantilla adjunta. En Word, inserta la imagen en vez de vincularla y, en Programador > Plantilla de documento, deja «Normal». Guárdalo y súbelo de nuevo.',
  payload_too_large: 'El archivo es demasiado grande. El máximo es 10 MB.',
  reader_busy: 'El sistema está leyendo otro archivo. Intenta de nuevo en un minuto.',
  duplicate_version: 'Esa versión ya está registrada. Escribe otro número o anula la anterior.',
  duplicate_effective_date: 'Otra versión ya rige desde esa fecha. Elige otra.',
  not_latest: 'Solo se puede anular la última versión. Recarga la página.',
  rate_limited: 'Demasiadas solicitudes seguidas. Espera un minuto.',
};

function issueText({ type, path = '' }: FormDesignIssueDto): string {
  switch (type) {
    case 'no_tags':
      return 'El archivo no tiene marcadores, por ejemplo {titulo}.';
    case 'invalid_field_name':
      return `El nombre «${path}» no es válido: empieza con minúscula y usa solo letras sin tildes y números.`;
    case 'kind_conflict':
      return `«${path}» se usa como dos tipos de campo distintos. Usa un nombre para cada uno.`;
    case 'too_deep':
      return `«${path}» está dentro de demasiadas secciones. El máximo son tres niveles.`;
    case 'too_many_fields':
      return 'El archivo tiene demasiados marcadores. El máximo son 300.';
    case 'unknown_field':
      return `«${path}» no es un campo de este formato. Mira los nombres en el formato base.`;
    case 'wrong_kind':
      return `«${path}» no es del tipo que este formato espera. Mira cómo está en el formato base.`;
    case 'syntax':
      return `Hay un marcador mal escrito${path && ` cerca de «${path}»`}: revisa las llaves y que cada sección se cierre.`;
  }
}

const correctTags = 'Corrige los marcadores del archivo y súbelo de nuevo.';

export const kindNames: Record<FormFieldKindDto, string> = {
  text: 'Texto',
  photos: 'Fotos',
  list: 'Lista que se repite',
  condition: 'Sección opcional',
};

const invalidTemplateSchema = z.object({ issues: z.array(formDesignIssueSchema) });

export function FormTemplateProblem({ error }: { error: Error }) {
  const code = error instanceof ApiProblem ? error.code : '';
  const invalid = code === 'invalid_template' && error instanceof ApiProblem;
  const issues = invalid
    ? (invalidTemplateSchema.safeParse(error.extensions).data?.issues ?? [])
    : [];
  return (
    <Alert variant="destructive">
      {invalid && <AlertTitle>{correctTags}</AlertTitle>}
      <AlertDescription>
        {invalid ? (
          <IssueList texts={issues.map(issueText)} />
        ) : (
          (messages[code] ?? 'No se pudo completar la acción. Intenta de nuevo.')
        )}
      </AlertDescription>
    </Alert>
  );
}

function IssueList({ texts }: { texts: string[] }) {
  return (
    <ul className="list-disc pl-4">
      {[...new Set(texts)].map((text) => (
        <li key={text}>{text}</li>
      ))}
    </ul>
  );
}

type KnownFieldsDto = NonNullable<InspectedFormDesignDto['knownFields']>;

/** Tags the app would leave empty or broken: the file cannot be registered with them. */
export const hasUnusableTags = (known: KnownFieldsDto | null | undefined): boolean =>
  !!known && known.unknown.length + known.mismatched.length > 0;

export function KnownFieldsNotice({ code, known }: { code: string; known: KnownFieldsDto }) {
  const { unknown, mismatched, missing } = known;
  return (
    <>
      {hasUnusableTags(known) && (
        <Alert variant="destructive">
          <AlertTitle>{correctTags}</AlertTitle>
          <AlertDescription>
            <IssueList
              texts={[
                ...unknown.map((path) => issueText({ type: 'unknown_field', path })),
                ...mismatched.map(
                  ({ path, expected, found }) =>
                    `«${path}» debe ser ${kindNames[expected].toLowerCase()} y está como ${kindNames[found].toLowerCase()}.`,
                ),
              ]}
            />
          </AlertDescription>
        </Alert>
      )}
      {missing.length > 0 && (
        <p>
          Este formato no incluye: {missing.map((path) => formFieldName(code, path)).join(', ')}.
        </p>
      )}
    </>
  );
}
