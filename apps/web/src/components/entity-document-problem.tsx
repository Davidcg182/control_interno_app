import { type DocumentReadFailureDto, documentReadFailureSchema } from '@app/regulations/contracts';
import { ApiProblem } from '@/api/client';
import { Alert, AlertDescription } from '@/components/ui/alert';

const messages: Record<string, string> = {
  validation_failed: 'Revisa los datos: el código, el título, la versión, la fecha y el motivo.',
  unsupported_file_extension: 'Elige un archivo .pdf.',
  unsupported_media_type: 'Elige un archivo .pdf.',
  payload_too_large: 'El PDF supera los 20 MB.',
  no_sections:
    'El documento no tiene títulos que permitan dividirlo en secciones. Revisa que sea el archivo correcto.',
  document_conflict:
    'Ese código ya está registrado con otro título o tipo. Usa «Nueva versión» en el documento.',
  effective_from_not_after_current:
    'La fecha debe ser posterior a la última versión o retiro del documento.',
  nothing_to_retire: 'El documento no tiene una versión que retirar.',
  already_retired: 'El documento ya está retirado.',
  retired_from_not_after_current:
    'La fecha debe ser posterior a la de la última versión del documento.',
  not_latest: 'Solo se puede anular la última versión o el último retiro. Recarga la página.',
  embedding_unavailable:
    'El servicio de IA que indexa el texto no respondió. Intenta en unos minutos.',
  service_limit_reached:
    'No pudimos registrar el documento. No se guardó nada. Comunícate con soporte para completarlo.',
  time_limit_exceeded: 'Leer el documento tardó demasiado y se detuvo. Intenta de nuevo.',
  reader_busy: 'El sistema está leyendo otro archivo. Intenta de nuevo en un minuto.',
  rate_limited: 'Demasiadas solicitudes seguidas. Espera un minuto.',
};

const readFailures: Record<DocumentReadFailureDto, string> = {
  not_a_pdf: 'El archivo no es un PDF.',
  encrypted: 'El PDF tiene contraseña. Sube uno sin protección.',
  no_text: 'El PDF no tiene texto: parece escaneado. Sube el original.',
  too_large: 'El PDF es demasiado grande.',
  too_many_pages: 'El PDF tiene demasiadas páginas.',
  timeout: 'Leer el PDF tomó demasiado tiempo. Intenta de nuevo.',
  unreadable: 'El PDF está dañado y no se pudo leer.',
};

function textOf(error: Error): string | undefined {
  if (!(error instanceof ApiProblem)) return undefined;
  if (error.code !== 'document_unreadable') return messages[error.code];
  const reason = documentReadFailureSchema.safeParse(error.extensions['reason']);
  return readFailures[reason.data ?? 'unreadable'];
}

export function EntityDocumentProblem({ error }: { error: Error }) {
  return (
    <Alert variant="destructive">
      <AlertDescription>
        {textOf(error) ?? 'No se pudo completar la acción. Intenta de nuevo.'}
      </AlertDescription>
    </Alert>
  );
}
